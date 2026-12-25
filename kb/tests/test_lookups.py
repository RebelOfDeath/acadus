"""Metadata lookups before an import: batched per service, remembered between the plan and the run,
and never held up by a service that refuses."""
import json
from collections import Counter

import pytest

from acadus_kb import metadata
from acadus_kb.config import Config
from acadus_kb.intake import check_duplicates, enrich
from acadus_kb.kb import Store
from acadus_kb.lookups import Lookups, prefetched
from acadus_kb.net import Net, Offline
from acadus_kb.sources import Candidate

N = 12
ATOM = '<feed xmlns="http://www.w3.org/2005/Atom">{}</feed>'
ENTRY = ('<entry><id>http://arxiv.org/abs/{id}v2</id><title>Arxiv paper {id}</title><published>2024-01-01T00:00:00Z</published>'
         '<author><name>Ada Example</name></author><summary>Abstract of {id}</summary></entry>')


class Resp:
    def __init__(self, status=200, data=None, text=None, headers=None):
        self.status_code, self.headers = status, headers or {}
        self.text = text if text is not None else json.dumps(data)

    def json(self):
        return json.loads(self.text)


class Services:
    """Crossref without abstracts, OpenAlex that knows nothing, and Semantic Scholar with abstracts."""

    def __init__(self):
        self.calls = []
        self.batches_fail = False
        self.unknown = set()        # DOIs that no service knows

    def work(self, doi):
        return {"DOI": doi, "title": [f"Paper {doi}"], "author": [{"given": "Ada", "family": "Example"}],
                "issued": {"date-parts": [[2024]]}}

    def paper(self, key):
        doi = key.split(":", 1)[1]
        return None if doi in self.unknown else {
            "paperId": f"s2-{doi}", "title": f"Paper {doi}", "year": 2024, "abstract": f"Abstract of {doi}",
            "authors": [{"name": "Ada Example"}], "externalIds": {"DOI": doi}}

    def __call__(self, net, url, params=None, headers=None, stream=False, body=None):
        params, host = params or {}, url.split("/")[2]
        batch = body is not None or url.endswith("/works") or "," in params.get("id_list", "")
        self.calls.append((host, "batch" if batch else "single"))
        if batch and self.batches_fail:
            return Resp(400, {})
        if host == "api.crossref.org":
            if batch:
                dois = [f.removeprefix("doi:") for f in params["filter"].split(",")]
                return Resp(data={"message": {"items": [self.work(d.upper()) for d in reversed(dois) if d not in self.unknown]}})
            doi = url.split("/works/", 1)[1]
            return Resp(404, {}) if doi in self.unknown else Resp(data={"message": self.work(doi)})
        if host == "export.arxiv.org":
            return Resp(text=ATOM.format("".join(ENTRY.format(id=i) for i in reversed(params["id_list"].split(",")))))
        if host == "api.semanticscholar.org":
            if batch:
                return Resp(data=[self.paper(k) for k in body["ids"]])
            paper = self.paper(url.rsplit("/paper/", 1)[1])
            return Resp(data=paper) if paper else Resp(404, {})
        assert host == "api.openalex.org", url
        return Resp(404, {})

    def count(self):
        return Counter(self.calls)


@pytest.fixture
def services(monkeypatch):
    fake = Services()
    monkeypatch.setattr(Net, "request", lambda self, url, **kw: fake(self, url, **kw))
    monkeypatch.setattr("acadus_kb.lookups.PACE", {"*": 0.0, "api.crossref.org": 0, "export.arxiv.org": 0,
                                                   "api.openalex.org": 0, "api.semanticscholar.org": 0})
    return fake


def dois(n=N):
    return [Candidate(source="doi", origin=f"10.1234/p{i}", source_ids={"doi": f"10.1234/p{i}"}) for i in range(n)]


def test_many_papers_take_one_request_per_service_with_a_batch_form(kb, services):
    out = check_duplicates(kb, Store(kb), dois(), Net(kb.config))
    assert [o["title"] for o in out] == [f"Paper 10.1234/P{i}" for i in range(N)]
    assert all(o["candidate"].abstract == f"Abstract of 10.1234/p{i}" for i, o in enumerate(out))
    assert services.count() == {("api.crossref.org", "batch"): 1, ("api.openalex.org", "single"): N,
                                ("api.semanticscholar.org", "batch"): 1}


def test_arxiv_papers_are_asked_for_together(kb, services):
    cands = [Candidate(source="arxiv", origin=f"2401.0000{i}", source_ids={"arxiv": f"2401.0000{i}"}) for i in range(1, 6)]
    out = check_duplicates(kb, Store(kb), cands, Net(kb.config))
    assert [o["title"] for o in out] == [f"Arxiv paper 2401.0000{i}" for i in range(1, 6)]
    assert services.count()[("export.arxiv.org", "batch")] == 1 and ("export.arxiv.org", "single") not in services.count()


def test_the_run_after_the_plan_asks_nothing_again(kb, services):
    first = check_duplicates(kb, Store(kb), dois(), Net(kb.config))
    services.calls.clear()
    second = check_duplicates(kb, Store(kb), dois(), Net(kb.config))
    assert services.calls == []
    assert [o["title"] for o in first] == [o["title"] for o in second]


def test_batched_answers_equal_single_ones(kb, services):
    services.unknown = {"10.1234/p3"}
    batched = [o["candidate"] for o in check_duplicates(kb, Store(kb), dois(), Net(kb.config))]
    single = [enrich(c, Net(kb.config)) for c in dois()]
    for b, s in zip(batched, single):
        assert (b.abstract, b.year, b.authors, b.ids()) == (s.abstract, s.year, s.authors, s.ids())
        assert (b.title or "").lower() == (s.title or "").lower()
    assert batched[3].title is None


def test_a_batch_that_fails_falls_back_to_single_requests(kb, services):
    services.batches_fail = True
    out = check_duplicates(kb, Store(kb), dois(4), Net(kb.config))
    assert all(o["title"] and o["candidate"].abstract for o in out)
    assert services.count()[("api.crossref.org", "single")] == 4


def test_a_service_that_refuses_is_dropped_and_asked_again_next_time(kb, services, monkeypatch):
    real, down = Net.request, [True]

    def request(self, url, **kw):
        if "semanticscholar" in url and down[0]:
            services.calls.append(("s2", "refused"))
            return Resp(429, {})
        return real(self, url, **kw)
    monkeypatch.setattr(Net, "request", request)
    out = check_duplicates(kb, Store(kb), dois(), Net(kb.config))
    assert all(o["title"] and not o["candidate"].abstract for o in out)
    assert services.count()[("s2", "refused")] == 1
    down[0] = False
    assert all(o["candidate"].abstract for o in check_duplicates(kb, Store(kb), dois(), Net(kb.config)))


def test_offline_and_stand_in_nets_are_left_alone(kb):
    offline = Net(kb.config, offline=True)
    assert prefetched(kb, offline, dois()) is offline and prefetched(kb, None, dois()) is None


def test_parallel_requests_to_one_host_keep_its_pace(kb):
    http = Lookups(kb, Net(kb.config))
    http.pace, waits = {"*": 0.0, "h": 1.0}, []
    http.sleep = waits.append
    for _ in range(4):
        http._wait("h")
    assert [round(w) for w in waits] == [1, 2, 3]


# Net: waiting on a service that refuses ------------------------------------------------------

def net_answering(monkeypatch, *answers):
    net, sleeps, queue, seen = Net(Config({})), [], list(answers), []

    def get(url, **kw):
        seen.append(kw["headers"])
        return queue.pop(0) if len(queue) > 1 else queue[0]
    monkeypatch.setattr(net.session, "get", get)
    monkeypatch.setattr("acadus_kb.net.time.sleep", sleeps.append)
    return net, sleeps, seen


def test_the_last_retry_is_not_followed_by_a_wait_and_the_host_gets_no_more_retries(monkeypatch):
    net, sleeps, seen = net_answering(monkeypatch, Resp(429, {}))
    assert net.request("https://h.example/a").status_code == 429
    assert sleeps == [1, 2, 4, 8] and len(seen) == 5
    assert net.request("https://h.example/b").status_code == 429
    assert len(sleeps) == 4 and len(seen) == 6


def test_a_host_that_answers_again_gets_its_retries_back(monkeypatch):
    net, sleeps, _ = net_answering(monkeypatch, *[Resp(429, {})] * 5, Resp(200, {}), Resp(429, {}), Resp(200, {}))
    net.request("https://h.example/a")
    assert net.request("https://h.example/b").status_code == 200
    assert net.request("https://h.example/c").status_code == 200 and len(sleeps) == 5


def test_a_wait_of_hours_is_not_waited_for(monkeypatch):
    net, sleeps, seen = net_answering(monkeypatch, Resp(429, {}, headers={"Retry-After": "56374"}))
    assert net.request("https://api.openalex.org/works", params={"filter": "x"}).status_code == 429
    assert sleeps == [] and len(seen) == 1


def test_an_api_key_goes_only_to_its_own_service(monkeypatch):
    monkeypatch.setenv("SEMANTIC_SCHOLAR_API_KEY", "test-s2")
    monkeypatch.setenv("OPENALEX_API_KEY", "test-oa")
    net, _, seen = net_answering(monkeypatch, Resp(200, {}))
    for host in ("api.semanticscholar.org", "api.openalex.org", "api.crossref.org"):
        net.request(f"https://{host}/x")
    assert seen[0]["x-api-key"] == "test-s2" and "Authorization" not in seen[0]
    assert seen[1]["Authorization"] == "Bearer test-oa" and "x-api-key" not in seen[1]
    assert not {"x-api-key", "Authorization"} & set(seen[2])


def test_references_openalex_could_not_list_are_not_reported_as_none(monkeypatch):
    class Half:
        email = ""

        def get_json(self, url, params=None, headers=None):
            if url.endswith("/works"):
                return None
            return {"id": "https://openalex.org/W1", "display_name": "T", "cited_by_count": 7,
                    "referenced_works": ["https://openalex.org/W2"]}
    assert metadata.openalex_references(Half(), {"doi": "10.1/x"}) == (None, 7)


def test_an_offline_net_raises_before_any_request():
    with pytest.raises(Offline):
        Net(Config({}), offline=True).request("https://h.example/a")

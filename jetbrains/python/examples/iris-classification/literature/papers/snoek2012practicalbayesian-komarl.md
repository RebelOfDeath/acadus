---
schema_version: 2
paper_id: snoek2012practicalbayesian-komarl
source_ids:
  arxiv: '1206.2944'
  openalex: W2131241448
title: Practical Bayesian Optimization of Machine Learning Algorithms
authors:
- Jasper Snoek
- Hugo Larochelle
- Ryan P. Adams
affiliations:
- University of Toronto, Canada
- Université de Sherbrooke, Canada
- Harvard University, United States
year: 2012
venue: arXiv
url: https://arxiv.org/abs/1206.2944
abstract: Machine learning algorithms frequently require careful tuning of model hyperparameters, regularization terms, and optimization parameters. Unfortunately, this tuning is often a "black art" that requires expert experience, unwritten rules of thumb, or sometimes brute-force search. Much more appealing is the idea of developing automatic approaches which can optimize the performance of a given learning algorithm to the task at hand. In this work, we consider the automatic tuning problem within the framework of Bayesian optimization, in which a learning algorithm's generalization performance is modeled as a sample from a Gaussian process (GP). The tractable posterior distribution induced by the GP leads to efficient use of the information gathered by previous experiments, enabling optimal choices about what parameters to try next. Here we show how the effects of the Gaussian process prior and the associated inference procedure can have a large impact on the success or failure of Bayesian optimization. We show that thoughtful choices can lead to results that exceed expert-level performance in tuning machine learning algorithms. We also describe new algorithms that take into account the variable cost (duration) of learning experiments and that can leverage the presence of multiple cores for parallel experimentation. We show that these proposed algorithms improve on previous automatic procedures and can reach or surpass human expert-level optimization on a diverse set of contemporary algorithms including latent Dirichlet allocation, structured SVMs and convolutional neural networks.
tags: []
reading:
  status: unread
  added_at: 2026-10-04
  read_at: null
  priority: null
concepts: []
challenges: []
claims:
- id: snoek2012practicalbayesian-komarl#c1
  kind: recommendation
  text: A fully Bayesian treatment of GP kernel hyperparameters (via MCMC integration) is more robust than optimizing a point estimate of the hyperparameters.
  strength: argued
  evidence: we argue that a fully Bayesian treatment of the GP kernel parameters is of critical importance to robust results, in contrast to the more standard procedure of optimizing hyperparameters
  location: Introduction
- id: snoek2012practicalbayesian-komarl#c2
  kind: recommendation
  text: The ARD Matérn 5/2 kernel is preferable to the squared-exponential kernel for Bayesian optimization of ML hyperparameters because the latter produces unrealistically smooth sample functions.
  strength: argued
  evidence: However, sample functions with this covariance function are unrealistically smooth for practical optimization problems. We instead propose the use of the ARD Mat´ern 5 _/_ 2 kernel
  location: Section 3.1
- id: snoek2012practicalbayesian-komarl#c3
  kind: finding
  text: On Branin-Hoo, integrating over GP hyperparameters outperforms using a point estimate, and GP EI substantially outperforms the Tree Parzen Algorithm.
  strength: reported-statistic
  evidence: On Branin-Hoo, integrating over hyperparameters is superior to using a point estimate and the GP EI significantly outperforms TPA, finding the minimum in fewer than half as many evaluations
  location: Section 4.1
- id: snoek2012practicalbayesian-komarl#c4
  kind: finding
  text: Parallelized GP EI MCMC finds better hyperparameters for online LDA in significantly less wallclock time than sequential GP EI MCMC, and outperforms the grid search used by Hoffman et al.
  strength: qualitative
  evidence: we see that parallelized GP EI MCMC finds the best parameters in significantly less time
  location: Section 4.2
- id: snoek2012practicalbayesian-komarl#c5
  kind: finding
  text: The choice of covariance function significantly affects optimization performance on the structured SVM motif-finding task, with the squared exponential kernel being too restrictive.
  strength: qualitative
  evidence: The assumption of the infinite differentiability of the underlying function as imposed by the commonly used squared exponential is too restrictive for this problem.
  location: Section 4.3
- id: snoek2012practicalbayesian-komarl#c6
  kind: finding
  text: GP EI MCMC found CNN hyperparameters on CIFAR-10 that achieved a test error over 3% better than a human expert, surpassing the published state of the art.
  strength: reported-statistic
  evidence: The best hyperparameters found by the GP EI MCMC approach achieve an error on the _test set_ of 14 _._ 98%, which is over 3% better than the expert and the state of the art on CIFAR-10
  location: Section 4.4
related_work: []
mentions:
- citation_text: Bergstra et al. (2011)
  doi: null
  arxiv: null
  title: Algorithms for hyper-parameter optimization
  relation: compares-against
  evidence: We first compare to standard approaches and the recent Tree Parzen Algorithm (TPA) of Bergstra et al. (2011) on two standard problems.
  location: Section 4.1
- citation_text: Hoffman et al. (2010)
  doi: null
  arxiv: null
  title: Online learning for latent Dirichlet allocation
  relation: builds-on
  evidence: We used the code made publically available by Hoffman et al. (2010) to run experiments with online LDA on a collection of Wikipedia articles.
  location: Section 4.2
- citation_text: Miller et al. (2012)
  doi: null
  arxiv: null
  title: Max-margin min-entropy models
  relation: builds-on
  evidence: we consider optimizing the learning parameters of Max-Margin Min-Entropy (M3E) Models (Miller et al., 2012), which include Latent Structured Support Vector Machines
  location: Section 4.3
- citation_text: Krizhevsky (2009)
  doi: null
  arxiv: null
  title: Learning multiple layers of features from tiny images
  relation: compares-against
  evidence: This model has been carefully tuned by a human expert (Krizhevsky, 2009) to achieve a highly competitive result of 18% test error
  location: Section 4.4
- citation_text: Coates and Ng (2011)
  doi: null
  arxiv: null
  title: Selecting receptive fields in deep networks
  relation: compares-against
  evidence: which matches the published state of the art result (Coates and Ng, 2011) on CIFAR-10
  location: Section 4.4
claim_links: []
cites: []
cited_by_count_external: 6312
extraction:
  status: full
  text_source: arxiv
  text_hash: sha256:eb91e9cb6ecf8fe69bf89276510a8aeb48054e0299ded6522c0be8ab8a4fcdad
  stages:
    acquire:
      version: acquire-2
      at: 2026-10-04T13:34:08Z
      input: 53e36bdb56ba
    card:
      version: card-dbfe82
      at: 2026-10-04T13:37:18Z
      input: sha256:eb91e9cb6ecf8fe69bf89276510a8aeb48054e0299ded6522c0be8ab8a4fcdad
    links:
      version: links-1
      at: 2026-10-04T13:38:29Z
      citations: full
human_reviewed: false
---

## Paper details
- **Authors:** Jasper Snoek, Hugo Larochelle, Ryan P. Adams
- **Affiliations:** University of Toronto, Canada; Université de Sherbrooke, Canada; Harvard University, United States
- **Published:** arXiv, 2012
- **Read the paper:** [arxiv.org/abs/1206.2944](https://arxiv.org/abs/1206.2944)
- **Text:** full text (arxiv)

## Summary
This paper proposes practical improvements to Bayesian optimization for tuning hyperparameters of machine learning algorithms, treating generalization performance as a sample from a Gaussian process. The authors identify good practices such as a fully Bayesian treatment of GP kernel hyperparameters and the use of the Matérn 5/2 kernel, and introduce new algorithms that account for variable experiment cost and that leverage multi-core parallelism. They show empirically that their methods can match or exceed expert-level performance on tuning latent Dirichlet allocation, structured SVMs, and convolutional neural networks.

**Contributions**
- Identification of good practices for Bayesian optimization of ML algorithms, including a fully Bayesian treatment of GP kernel hyperparameters via MCMC integration
- Proposal and evaluation of the ARD Matérn 5/2 covariance function as an alternative to the commonly used squared exponential kernel
- A new algorithm (expected improvement per second) that accounts for variable experiment duration/cost
- A Monte Carlo acquisition algorithm for parallelizing Bayesian optimization across multiple cores using pending-evaluation 'fantasies'
- Empirical demonstration that these methods reach or surpass human expert-level hyperparameter tuning on LDA, structured SVMs, and convolutional neural networks

## Method
The authors model the unknown objective (generalization performance) as a Gaussian process and use acquisition functions such as expected improvement to select hyperparameter settings; they integrate over GP hyperparameters via slice-sampling MCMC rather than optimizing a point estimate, model execution duration jointly with performance to produce an expected-improvement-per-second acquisition, and use Monte Carlo 'fantasy' sampling over pending evaluations to parallelize optimization across multiple cores. They evaluate these methods empirically on benchmark functions (Branin-Hoo), logistic regression on MNIST, online LDA, structured SVMs (M3E models) for protein motif finding, and convolutional neural networks on CIFAR-10.

## Limitations (as stated by the authors)
Not stated by the authors.

## Conclusions
The authors conclude that their Bayesian optimization methods find better hyperparameters significantly faster than the approaches used by the original authors of the benchmarked algorithms, and that their algorithms surpassed a human expert at selecting hyperparameters on CIFAR-10, beating the state of the art by over 3%.

## Claims
- `c1` *recommendation, argued*: A fully Bayesian treatment of GP kernel hyperparameters (via MCMC integration) is more robust than optimizing a point estimate of the hyperparameters. Evidence: "we argue that a fully Bayesian treatment of the GP kernel parameters is of critical importance to robust results, in contrast to the more standard procedure of optimizing hyperparameters" (Introduction)
- `c2` *recommendation, argued*: The ARD Matérn 5/2 kernel is preferable to the squared-exponential kernel for Bayesian optimization of ML hyperparameters because the latter produces unrealistically smooth sample functions. Evidence: "However, sample functions with this covariance function are unrealistically smooth for practical optimization problems. We instead propose the use of the ARD Mat´ern 5 _/_ 2 kernel" (Section 3.1)
- `c3` *finding, reported-statistic*: On Branin-Hoo, integrating over GP hyperparameters outperforms using a point estimate, and GP EI substantially outperforms the Tree Parzen Algorithm. Evidence: "On Branin-Hoo, integrating over hyperparameters is superior to using a point estimate and the GP EI significantly outperforms TPA, finding the minimum in fewer than half as many evaluations" (Section 4.1)
- `c4` *finding, qualitative*: Parallelized GP EI MCMC finds better hyperparameters for online LDA in significantly less wallclock time than sequential GP EI MCMC, and outperforms the grid search used by Hoffman et al. Evidence: "we see that parallelized GP EI MCMC finds the best parameters in significantly less time" (Section 4.2)
- `c5` *finding, qualitative*: The choice of covariance function significantly affects optimization performance on the structured SVM motif-finding task, with the squared exponential kernel being too restrictive. Evidence: "The assumption of the infinite differentiability of the underlying function as imposed by the commonly used squared exponential is too restrictive for this problem." (Section 4.3)
- `c6` *finding, reported-statistic*: GP EI MCMC found CNN hyperparameters on CIFAR-10 that achieved a test error over 3% better than a human expert, surpassing the published state of the art. Evidence: "The best hyperparameters found by the GP EI MCMC approach achieve an error on the _test set_ of 14 _._ 98%, which is over 3% better than the expert and the state of the art on CIFAR-10" (Section 4.4)

## Concepts
_No concepts linked yet._

## Challenges
_No challenges linked yet._

## Related work in this knowledge base
- *compares-against* Bergstra et al. (2011) (not in this knowledge base)
- *builds-on* Hoffman et al. (2010) (not in this knowledge base)
- *builds-on* Miller et al. (2012) (not in this knowledge base)
- *compares-against* Krizhevsky (2009) (not in this knowledge base)
- *compares-against* Coates and Ng (2011) (not in this knowledge base)

## Notes

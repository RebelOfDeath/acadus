---
schema_version: 2
paper_id: loshchilov2017decoupledweight-bialxr
source_ids:
  arxiv: '1711.05101'
  openalex: W2908510526
title: Decoupled Weight Decay Regularization
authors:
- Ilya Loshchilov
- Frank Hutter
affiliations:
- University of Freiburg, Germany
year: 2017
venue: arXiv
url: https://arxiv.org/abs/1711.05101
abstract: L$_2$ regularization and weight decay regularization are equivalent for standard stochastic gradient descent (when rescaled by the learning rate), but as we demonstrate this is \emph{not} the case for adaptive gradient algorithms, such as Adam. While common implementations of these algorithms employ L$_2$ regularization (often calling it "weight decay" in what may be misleading due to the inequivalence we expose), we propose a simple modification to recover the original formulation of weight decay regularization by \emph{decoupling} the weight decay from the optimization steps taken w.r.t. the loss function. We provide empirical evidence that our proposed modification (i) decouples the optimal choice of weight decay factor from the setting of the learning rate for both standard SGD and Adam and (ii) substantially improves Adam's generalization performance, allowing it to compete with SGD with momentum on image classification datasets (on which it was previously typically outperformed by the latter). Our proposed decoupled weight decay has already been adopted by many researchers, and the community has implemented it in TensorFlow and PyTorch; the complete source code for our experiments is available at https://github.com/loshchil/AdamW-and-SGDW
tags: []
reading:
  status: unread
  added_at: 2026-10-04
  read_at: null
  priority: null
concepts:
- slug: adam-optimizer
  relation: evaluates
  evidence: Adaptive gradient methods, such as AdaGrad (Duchi et al., 2011), RMSProp (Tieleman & Hinton, 2012), Adam (Kingma & Ba, 2014) and most recently AMSGrad (Reddi et al., 2018) have become a default method of choice
  location: Section 1
challenges: []
claims:
- id: loshchilov2017decoupledweight-bialxr#c1
  kind: finding
  text: L2 regularization and weight decay regularization are equivalent for standard SGD but not for adaptive gradient algorithms such as Adam.
  strength: argued
  evidence: L2 regularization and weight decay regularization are equivalent for standard stochastic gradient descent (when rescaled by the learning rate), but as we demonstrate this is not the case for adaptive gradient algorithms, such as Adam.
  location: Abstract
- id: loshchilov2017decoupledweight-bialxr#c2
  kind: finding
  text: Decoupling weight decay from the gradient update substantially improves Adam's generalization performance, achieving a 15% relative improvement in test error.
  strength: reported-statistic
  evidence: we show that Adam generalizes substantially better with decoupled weight decay than with L2 regularization, achieving 15% relative improvement in test error
  location: Section 1
- id: loshchilov2017decoupledweight-bialxr#c3
  kind: finding
  text: Decoupled weight decay renders the optimal learning rate and weight decay hyperparameters much more independent than when using L2 regularization.
  strength: qualitative
  evidence: we also demonstrate that our decoupled weight decay renders the optimal settings of the learning rate and the weight decay factor much more independent, thereby easing hyperparameter optimization
  location: Section 1
- id: loshchilov2017decoupledweight-bialxr#c4
  kind: finding
  text: Adam with L2 regularization did not benefit from regularization, performing similarly with or without it, whereas SGD benefited from L2 regularization.
  strength: qualitative
  evidence: its best results obtained for non-zero L2 regularization factors were comparable to the best ones obtained without the L2 regularization, i.e., when λ = 0
  location: Section 4.2
- id: loshchilov2017decoupledweight-bialxr#c5
  kind: recommendation
  text: Practitioners should use decoupled weight decay (AdamW) along with a scheduled learning rate multiplier such as cosine annealing to improve Adam's performance.
  strength: argued
  evidence: Adam can substantially benefit from a scheduled learning rate multiplier.
  location: Section 1
- id: loshchilov2017decoupledweight-bialxr#c6
  kind: definition
  text: Weight decay as originally defined causes weights to decay exponentially by a fixed rate at each step, independent of the gradient-based optimizer update.
  strength: argued
  evidence: In the weight decay described by Hanson & Pratt (1988), the weights θ decay exponentially
  location: Section 2
- id: loshchilov2017decoupledweight-bialxr#c7
  kind: finding
  text: The optimal weight decay value depends on the total number of batch passes/weight updates performed, with larger runtimes requiring smaller weight decay.
  strength: qualitative
  evidence: Our empirical analysis of SGD and Adam suggests that the larger the runtime/number of batch passes to be performed, the smaller the optimal weight decay.
  location: Section 1
- id: loshchilov2017decoupledweight-bialxr#c8
  kind: finding
  text: AdamWR greatly speeds up the anytime performance of AdamW on CIFAR-10 and ImageNet32x32, up to a factor of 10 at the first restart.
  strength: reported-statistic
  evidence: AdamWR greatly sped up AdamW on CIFAR-10 and ImageNet32x32, up to a factor of 10 (see the results at the first restart)
  location: Section 4.4
related_work: []
mentions:
- citation_text: Wilson et al. (2017)
  doi: null
  arxiv: '1705.08292'
  title: The marginal value of adaptive gradient methods in machine learning
  relation: builds-on
  evidence: Following suggestions that adaptive gradient methods such as Adam might lead to worse generalization than SGD with momentum (Wilson et al., 2017), we identified and exposed the inequivalence
  location: Section 5
- citation_text: Gastaldi (2017)
  doi: null
  arxiv: '1705.07485'
  title: Shake-Shake regularization
  relation: builds-on
  evidence: Our experimental setup follows that of Gastaldi (2017), who proposed, in addition to L2 regularization, to apply the new Shake-Shake regularization
  location: Section 4
- citation_text: Loshchilov & Hutter (2016)
  doi: null
  arxiv: '1608.03983'
  title: 'SGDR: stochastic gradient descent with warm restarts'
  relation: extends
  evidence: In order to improve the anytime performance of SGDW and AdamW we extended them with the warm restarts we introduced in Loshchilov & Hutter (2016), to obtain SGDWR and AdamWR
  location: Section 4.4
- citation_text: Aitchison (2018)
  doi: null
  arxiv: '1507.02030'
  title: A unified theory of adaptive stochastic gradient descent as Bayesian filtering
  relation: builds-on
  evidence: We now discuss a justification of decoupled weight decay in the framework of Bayesian filtering for a unified theory of adaptive gradient algorithms due to Aitchison (2018)
  location: Section 3
- citation_text: Zhang et al. (2018)
  doi: null
  arxiv: '1810.12281'
  title: Three mechanisms of weight decay regularization
  relation: compares-against
  evidence: Zhang et al. (2018) compared L2 regularization vs. weight decay for SGD, Adam and the Kronecker-Factored Approximate Curvature (K-FAC) optimizer
  location: Section 4.5
claim_links: []
cites: []
cited_by_count_external: 9407
extraction:
  status: full
  text_source: arxiv
  text_hash: sha256:bae7ed4d888010b6166bd66e6b704a7a087a591590da6ef05124e60c66da0091
  stages:
    acquire:
      version: acquire-2
      at: 2026-10-04T13:34:03Z
      input: 77cdb6192752
    card:
      version: card-dbfe82
      at: 2026-10-04T13:36:33Z
      input: sha256:bae7ed4d888010b6166bd66e6b704a7a087a591590da6ef05124e60c66da0091
    links:
      version: links-1
      at: 2026-10-04T13:38:29Z
      citations: full
human_reviewed: false
---

## Paper details
- **Authors:** Ilya Loshchilov, Frank Hutter
- **Affiliations:** University of Freiburg, Germany
- **Published:** arXiv, 2017
- **Read the paper:** [arxiv.org/abs/1711.05101](https://arxiv.org/abs/1711.05101)
- **Text:** full text (arxiv)

## Summary
The paper shows that L2 regularization and weight decay, while equivalent for standard SGD, are not equivalent for adaptive gradient methods like Adam, causing Adam to generalize worse than SGD with momentum on many tasks. The authors propose decoupling weight decay from the gradient-based update to recover the original weight decay formulation, yielding AdamW and SGDW. They empirically demonstrate that decoupled weight decay improves Adam's generalization substantially and decouples the optimal weight decay from the learning rate, and further propose normalized weight decay and warm restarts (AdamWR/SGDWR) for improved anytime performance.

**Contributions**
- Formally proved that L2 regularization and weight decay are not equivalent for adaptive gradient methods such as Adam, though they are equivalent for standard SGD
- Proposed decoupled weight decay variants of SGD and Adam (SGDW and AdamW) that decouple weight decay from the gradient-based update
- Showed empirically that AdamW substantially improves Adam's generalization performance (15% relative improvement in test error) and decouples optimal weight decay from learning rate
- Introduced normalized weight decay to reduce dependence of the optimal weight decay on the training budget
- Introduced AdamWR and SGDWR, combining decoupled weight decay with cosine annealing warm restarts for improved anytime performance

## Method
The authors derive formal propositions showing the (in)equivalence of L2 regularization and weight decay for SGD and adaptive gradient algorithms, then propose decoupled weight decay algorithms (SGDW, AdamW) and justify them via a Bayesian filtering view of adaptive gradient methods. They empirically validate these on CIFAR-10 and ImageNet32x32 using Shake-Shake ResNet architectures, varying learning rate schedules, training budgets, and weight decay/L2 regularization settings via grid search.

## Limitations (as stated by the authors)
Our results obtained on image classification datasets must be verified on a wider range of tasks, especially ones where the use of regularization is expected to be important. (Conclusion and Future Work)

## Conclusions
The authors conclude that decoupled weight decay (AdamW) yields substantially better generalization performance than Adam with L2 regularization, closing much of the performance gap between Adam and SGD with momentum. They also show that warm restarts further improve the anytime performance of both SGDW and AdamW.

## Claims
- `c1` *finding, argued*: L2 regularization and weight decay regularization are equivalent for standard SGD but not for adaptive gradient algorithms such as Adam. Evidence: "L2 regularization and weight decay regularization are equivalent for standard stochastic gradient descent (when rescaled by the learning rate), but as we demonstrate this is not the case for adaptive gradient algorithms, such as Adam." (Abstract)
- `c2` *finding, reported-statistic*: Decoupling weight decay from the gradient update substantially improves Adam's generalization performance, achieving a 15% relative improvement in test error. Evidence: "we show that Adam generalizes substantially better with decoupled weight decay than with L2 regularization, achieving 15% relative improvement in test error" (Section 1)
- `c3` *finding, qualitative*: Decoupled weight decay renders the optimal learning rate and weight decay hyperparameters much more independent than when using L2 regularization. Evidence: "we also demonstrate that our decoupled weight decay renders the optimal settings of the learning rate and the weight decay factor much more independent, thereby easing hyperparameter optimization" (Section 1)
- `c4` *finding, qualitative*: Adam with L2 regularization did not benefit from regularization, performing similarly with or without it, whereas SGD benefited from L2 regularization. Evidence: "its best results obtained for non-zero L2 regularization factors were comparable to the best ones obtained without the L2 regularization, i.e., when λ = 0" (Section 4.2)
- `c5` *recommendation, argued*: Practitioners should use decoupled weight decay (AdamW) along with a scheduled learning rate multiplier such as cosine annealing to improve Adam's performance. Evidence: "Adam can substantially benefit from a scheduled learning rate multiplier." (Section 1)
- `c6` *definition, argued*: Weight decay as originally defined causes weights to decay exponentially by a fixed rate at each step, independent of the gradient-based optimizer update. Evidence: "In the weight decay described by Hanson & Pratt (1988), the weights θ decay exponentially" (Section 2)
- `c7` *finding, qualitative*: The optimal weight decay value depends on the total number of batch passes/weight updates performed, with larger runtimes requiring smaller weight decay. Evidence: "Our empirical analysis of SGD and Adam suggests that the larger the runtime/number of batch passes to be performed, the smaller the optimal weight decay." (Section 1)
- `c8` *finding, reported-statistic*: AdamWR greatly speeds up the anytime performance of AdamW on CIFAR-10 and ImageNet32x32, up to a factor of 10 at the first restart. Evidence: "AdamWR greatly sped up AdamW on CIFAR-10 and ImageNet32x32, up to a factor of 10 (see the results at the first restart)" (Section 4.4)

## Concepts
- [[concepts/adam-optimizer|Adam optimizer]]: *evaluates*. "Adaptive gradient methods, such as AdaGrad (Duchi et al., 2011), RMSProp (Tieleman & Hinton, 2012), Adam (Kingma & Ba, 2014) and most recently AMSGrad (Reddi et al., 2018) have become a default method of choice" (Section 1)

## Challenges
_No challenges linked yet._

## Related work in this knowledge base
- *builds-on* Wilson et al. (2017) (not in this knowledge base)
- *builds-on* Gastaldi (2017) (not in this knowledge base)
- *extends* Loshchilov & Hutter (2016) (not in this knowledge base)
- *builds-on* Aitchison (2018) (not in this knowledge base)
- *compares-against* Zhang et al. (2018) (not in this knowledge base)

## Notes

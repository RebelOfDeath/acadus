---
schema_version: 2
paper_id: kingma2014adammethod-nva5f4
source_ids:
  arxiv: '1412.6980'
  openalex: W1522301498
title: 'Adam: A Method for Stochastic Optimization'
authors:
- Diederik P. Kingma
- Jimmy Ba
affiliations:
- University of Amsterdam, Netherlands
- OpenAI
- University of Toronto, Canada
year: 2014
venue: arXiv
url: https://arxiv.org/abs/1412.6980
abstract: We introduce Adam, an algorithm for first-order gradient-based optimization of stochastic objective functions, based on adaptive estimates of lower-order moments. The method is straightforward to implement, is computationally efficient, has little memory requirements, is invariant to diagonal rescaling of the gradients, and is well suited for problems that are large in terms of data and/or parameters. The method is also appropriate for non-stationary objectives and problems with very noisy and/or sparse gradients. The hyper-parameters have intuitive interpretations and typically require little tuning. Some connections to related algorithms, on which Adam was inspired, are discussed. We also analyze the theoretical convergence properties of the algorithm and provide a regret bound on the convergence rate that is comparable to the best known results under the online convex optimization framework. Empirical results demonstrate that Adam works well in practice and compares favorably to other stochastic optimization methods. Finally, we discuss AdaMax, a variant of Adam based on the infinity norm.
tags: []
reading:
  status: unread
  added_at: 2026-10-04
  read_at: null
  priority: null
concepts:
- slug: adam-optimizer
  relation: introduces
  evidence: We introduce _Adam_ , an algorithm for first-order gradient-based optimization of stochastic objective functions, based on adaptive estimates of lower-order moments.
  location: Abstract
- slug: dropout
  relation: assumes
  evidence: Objectives may also have other sources of noise than data subsampling, such as dropout (Hinton et al., 2012b) regularization.
  location: Introduction
challenges: []
claims:
- id: kingma2014adammethod-nva5f4#c1
  kind: finding
  text: Adam converges as fast as Adagrad on sparse feature problems and outperforms SGD with Nesterov momentum.
  strength: qualitative
  evidence: Adagrad outperforms SGD with Nesterov momentum by a large margin both with and without dropout noise. Adam converges as fast as Adagrad.
  location: Section 6.1
- id: kingma2014adammethod-nva5f4#c2
  kind: finding
  text: Adam makes faster progress than the Sum-of-Functions Optimizer in both iteration count and wall-clock time when training multi-layer neural networks.
  strength: qualitative
  evidence: Figure 2 shows that Adam makes faster progress in terms of both the number of iterations and wall-clock time.
  location: Section 6.2
- id: kingma2014adammethod-nva5f4#c3
  kind: finding
  text: Removing the bias-correction term, equivalent to RMSProp with momentum, causes instability when beta2 is close to 1.
  strength: qualitative
  evidence: values β 2 close to 1 indeed lead to instabilities in training when no bias correction term was present, especially at first few epochs of the training.
  location: Section 6.4
- id: kingma2014adammethod-nva5f4#c4
  kind: recommendation
  text: The authors recommend default hyperparameter values of alpha=0.001, beta1=0.9, beta2=0.999, and epsilon=10^-8 for Adam.
  strength: qualitative
  evidence: Good default settings for the tested machine learning problems are _α_ = 0 _._ 001, _β_ 1 = 0 _._ 9, _β_ 2 = 0 _._ 999 and _ϵ_ = 10
  location: Algorithm 1
- id: kingma2014adammethod-nva5f4#c5
  kind: definition
  text: AdaMax is defined as a variant of Adam that replaces the L2 norm-based second moment update with an infinity norm (max) based update, removing the need for bias correction of that term.
  strength: argued
  evidence: Note that, conveniently enough, we don’t need to correct for initialization bias in this case.
  location: Section 7.1
related_work: []
mentions:
- citation_text: AdaGrad (Duchi et al., 2011)
  doi: null
  arxiv: null
  title: Adaptive subgradient methods for online learning and stochastic optimization
  relation: compares-against
  evidence: We compare Adam to accelerated SGD with Nesterov momentum and Adagrad using minibatch size of 128.
  location: Section 6.1
- citation_text: RMSProp (Tieleman & Hinton, 2012)
  doi: null
  arxiv: null
  title: null
  relation: builds-on
  evidence: 'Our method is designed to combine the advantages of two recently popular methods: AdaGrad (Duchi et al., 2011), which works well with sparse gradients, and RMSProp (Tieleman'
  location: Introduction
- citation_text: Sum-of-Functions Optimizer (SFO) (Sohl-Dickstein et al., 2014)
  doi: null
  arxiv: null
  title: Fast large-scale optimization by unifying stochastic gradient and quasi-newton methods
  relation: compares-against
  evidence: We used their implementation and compared with Adam to train such models.
  location: Section 6.2
claim_links: []
cites: []
cited_by_count_external: 83445
extraction:
  status: full
  text_source: arxiv
  text_hash: sha256:fc6705cae4b3b9ef80cd8c29beb9e7553954f4019adbf942dd7e89b4d6c051e5
  stages:
    acquire:
      version: acquire-2
      at: 2026-10-04T13:33:52Z
      input: 2a816754eadd
    card:
      version: card-dbfe82
      at: 2026-10-04T13:35:17Z
      input: sha256:fc6705cae4b3b9ef80cd8c29beb9e7553954f4019adbf942dd7e89b4d6c051e5
    links:
      version: links-1
      at: 2026-10-04T13:38:29Z
      citations: full
human_reviewed: false
---

## Paper details
- **Authors:** Diederik P. Kingma, Jimmy Ba
- **Affiliations:** University of Amsterdam, Netherlands; OpenAI; University of Toronto, Canada
- **Published:** arXiv, 2014
- **Read the paper:** [arxiv.org/abs/1412.6980](https://arxiv.org/abs/1412.6980)
- **Text:** full text (arxiv)

## Summary
The paper introduces Adam, a first-order gradient-based optimization algorithm for stochastic objective functions that computes adaptive per-parameter learning rates from estimates of first and second moments of the gradients. It combines advantages of AdaGrad and RMSProp, includes a bias-correction mechanism for the moment estimates, and provides a theoretical regret bound under online convex optimization along with empirical validation on several machine learning models.

**Contributions**
- Proposes Adam, an adaptive moment estimation algorithm for stochastic optimization that is efficient, has low memory requirements, and is invariant to diagonal rescaling of gradients
- Introduces an initialization bias-correction technique for the first and second moment estimates
- Provides a theoretical regret bound showing Adam's convergence rate is comparable to the best known results in online convex optimization
- Introduces AdaMax, a variant of Adam based on the infinity norm
- Empirically demonstrates Adam's effectiveness and favorable comparison to other stochastic optimization methods across multiple machine learning models

## Method
The authors derive the Adam update rule from exponential moving averages of gradients and squared gradients with bias correction, analyze its convergence theoretically using the online convex optimization framework of Zinkevich (2003), and empirically evaluate it against SGD with Nesterov momentum, AdaGrad, RMSProp, AdaDelta, and SFO on logistic regression (MNIST, IMDB BoW), multi-layer neural networks, convolutional neural networks (CIFAR-10), and a variational autoencoder.

## Limitations (as stated by the authors)
Not stated by the authors.

## Conclusions
The authors conclude that Adam is a simple and computationally efficient algorithm for gradient-based optimization that combines the ability of AdaGrad to handle sparse gradients with the ability of RMSProp to handle non-stationary objectives, confirming the theoretical convergence analysis in convex problems and showing robustness across a wide range of non-convex machine learning optimization problems.

## Claims
- `c1` *finding, qualitative*: Adam converges as fast as Adagrad on sparse feature problems and outperforms SGD with Nesterov momentum. Evidence: "Adagrad outperforms SGD with Nesterov momentum by a large margin both with and without dropout noise. Adam converges as fast as Adagrad." (Section 6.1)
- `c2` *finding, qualitative*: Adam makes faster progress than the Sum-of-Functions Optimizer in both iteration count and wall-clock time when training multi-layer neural networks. Evidence: "Figure 2 shows that Adam makes faster progress in terms of both the number of iterations and wall-clock time." (Section 6.2)
- `c3` *finding, qualitative*: Removing the bias-correction term, equivalent to RMSProp with momentum, causes instability when beta2 is close to 1. Evidence: "values β 2 close to 1 indeed lead to instabilities in training when no bias correction term was present, especially at first few epochs of the training." (Section 6.4)
- `c4` *recommendation, qualitative*: The authors recommend default hyperparameter values of alpha=0.001, beta1=0.9, beta2=0.999, and epsilon=10^-8 for Adam. Evidence: "Good default settings for the tested machine learning problems are _α_ = 0 _._ 001, _β_ 1 = 0 _._ 9, _β_ 2 = 0 _._ 999 and _ϵ_ = 10" (Algorithm 1)
- `c5` *definition, argued*: AdaMax is defined as a variant of Adam that replaces the L2 norm-based second moment update with an infinity norm (max) based update, removing the need for bias correction of that term. Evidence: "Note that, conveniently enough, we don’t need to correct for initialization bias in this case." (Section 7.1)

## Concepts
- [[concepts/adam-optimizer|Adam optimizer]]: *introduces*. "We introduce _Adam_ , an algorithm for first-order gradient-based optimization of stochastic objective functions, based on adaptive estimates of lower-order moments." (Abstract)
- [[concepts/dropout|Dropout]]: *assumes*. "Objectives may also have other sources of noise than data subsampling, such as dropout (Hinton et al., 2012b) regularization." (Introduction)

## Challenges
_No challenges linked yet._

## Related work in this knowledge base
- *compares-against* AdaGrad (Duchi et al., 2011) (not in this knowledge base)
- *builds-on* RMSProp (Tieleman & Hinton, 2012) (not in this knowledge base)
- *compares-against* Sum-of-Functions Optimizer (SFO) (Sohl-Dickstein et al., 2014) (not in this knowledge base)

## Notes

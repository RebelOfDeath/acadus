---
schema_version: 2
paper_id: smith2015cyclicallearning-4bopku
source_ids:
  arxiv: '1506.01186'
title: Cyclical Learning Rates for Training Neural Networks
authors:
- Leslie N. Smith
affiliations:
- U.S. Naval Research Laboratory, United States
year: 2015
venue: arXiv
url: https://arxiv.org/abs/1506.01186
abstract: It is known that the learning rate is the most important hyper-parameter to tune for training deep neural networks. This paper describes a new method for setting the learning rate, named cyclical learning rates, which practically eliminates the need to experimentally find the best values and schedule for the global learning rates. Instead of monotonically decreasing the learning rate, this method lets the learning rate cyclically vary between reasonable boundary values. Training with cyclical learning rates instead of fixed values achieves improved classification accuracy without a need to tune and often in fewer iterations. This paper also describes a simple way to estimate "reasonable bounds" -- linearly increasing the learning rate of the network for a few epochs. In addition, cyclical learning rates are demonstrated on the CIFAR-10 and CIFAR-100 datasets with ResNets, Stochastic Depth networks, and DenseNets, and the ImageNet dataset with the AlexNet and GoogLeNet architectures. These are practical tools for everyone who trains neural networks.
tags: []
reading:
  status: unread
  added_at: 2026-10-04
  read_at: null
  priority: null
concepts: []
challenges: []
claims:
- id: smith2015cyclicallearning-4bopku#c1
  kind: finding
  text: Training CIFAR-10 with the CLR method reaches the same final accuracy as the fixed-rate baseline in far fewer iterations.
  strength: reported-statistic
  evidence: it is possible to fully train the network using the CLR method instead of tuning (red curve) within 25,000 iterations and attain the same accuracy
  location: Section 1
- id: smith2015cyclicallearning-4bopku#c2
  kind: finding
  text: Both increasing and decreasing the learning rate are essential to the benefits CLR provides, as shown by a decay-only policy performing worse.
  strength: reported-statistic
  evidence: providing evidence that both increasing and decreasing the learning rate are essential for the benefits of the CLR method
  location: Section 4.1.1
- id: smith2015cyclicallearning-4bopku#c3
  kind: recommendation
  text: A good setting for stepsize is 2 to 10 times the number of iterations in an epoch.
  strength: qualitative
  evidence: experiments show that it often is good to set stepsize equal to 2 - 10 times the number of iterations in an epoch
  location: Section 3.2
- id: smith2015cyclicallearning-4bopku#c4
  kind: recommendation
  text: Running CLR for at least 3 cycles trains the network most of the way, and 4 or more cycles achieves even better performance, with stopping best done at the end of a cycle.
  strength: qualitative
  evidence: Experiments show that replacing each step of a constant learning rate with at least 3 cycles trains the network weights most of the way and running for 4 or more cycles will achieve even better performance
  location: Section 3.2
- id: smith2015cyclicallearning-4bopku#c5
  kind: definition
  text: The LR range test estimates reasonable learning rate boundaries by running the model for a few epochs while linearly increasing the learning rate.
  strength: argued
  evidence: It is a LR range test; run your model for several epochs while letting the learning rate increase linearly between low and high LR values
  location: Section 3.3
- id: smith2015cyclicallearning-4bopku#c6
  kind: finding
  text: On batch-normalized sigmoid CIFAR-10 architecture, CLR substantially outperforms a fixed learning rate.
  strength: reported-statistic
  evidence: the final accuracy for the fixed learning rate (60.8%) is substantially lower than the cyclical learning rate final accuracy (72.2%)
  location: Section 4.1.2
- id: smith2015cyclicallearning-4bopku#c7
  kind: finding
  text: CLR combined with adaptive learning rate methods can reach the same accuracy as fixed-rate training in fewer iterations, though benefits vary by method.
  strength: qualitative
  evidence: the benefits from CLR are sometimes reduced, but CLR can still valuable as it sometimes provides benefit at essentially no cost
  location: Section 4.1.1
- id: smith2015cyclicallearning-4bopku#c8
  kind: finding
  text: CLR improves accuracy for ResNets, Stochastic Depth networks, and DenseNets on CIFAR-10 and CIFAR-100 compared to fixed learning rates.
  strength: reported-statistic
  evidence: The results from all of these experiments show similar or better accuracy performance when using CLR versus using a fixed learning rate
  location: Section 4.1.2
related_work: []
mentions:
- citation_text: 'Loshchilov and Hutter, Sgdr: Stochastic gradient descent with restarts, arXiv:1608.03983, 2016'
  doi: null
  arxiv: '1608.03983'
  title: 'Sgdr: Stochastic gradient descent with restarts'
  relation: compares-against
  evidence: CLR is likely most similar to the SGDR method [18] that appeared recently
  location: Section 2
- citation_text: Schaul et al., No more pesky learning rates, arXiv:1206.1106, 2012
  doi: null
  arxiv: '1206.1106'
  title: No more pesky learning rates
  relation: contradicts
  evidence: this paper demonstrates that a schedule of increasing the learning rate is more universally valuable
  location: Section 2
claim_links: []
cites:
- ioffe2015batchnormalization-ram22t
- kingma2014adammethod-nva5f4
cited_by_count_external: null
extraction:
  status: full
  text_source: arxiv
  text_hash: sha256:b3d6c9a654cfdd0493fd9c03236d67c73882c3dab9ce9ebcff0dc067417c2993
  stages:
    acquire:
      version: acquire-2
      at: 2026-10-04T13:34:06Z
      input: 8f85e4480b7e
    card:
      version: card-dbfe82
      at: 2026-10-04T13:36:33Z
      input: sha256:b3d6c9a654cfdd0493fd9c03236d67c73882c3dab9ce9ebcff0dc067417c2993
    links:
      version: links-1
      at: 2026-10-04T13:38:29Z
      citations: full
human_reviewed: false
---

## Paper details
- **Authors:** Leslie N. Smith
- **Affiliations:** U.S. Naval Research Laboratory, United States
- **Published:** arXiv, 2015
- **Read the paper:** [arxiv.org/abs/1506.01186](https://arxiv.org/abs/1506.01186)
- **Text:** full text (arxiv)

## Summary
This paper introduces cyclical learning rates (CLR), a method that lets the global learning rate vary cyclically between boundary values during training instead of monotonically decreasing it. It also proposes an 'LR range test' to estimate reasonable minimum and maximum boundary values with a single short training run. CLR is demonstrated across CIFAR-10, CIFAR-100, and ImageNet using architectures such as ResNets, Stochastic Depth networks, DenseNets, AlexNet, and GoogLeNet, achieving improved or comparable accuracy, often with fewer iterations and no extra computation.

**Contributions**
- A methodology for setting global learning rates that eliminates the need for numerous experiments to find best values and schedules, at essentially no additional computational cost.
- Demonstration of the surprising phenomenon that allowing the learning rate to rise and fall is beneficial overall even though it may temporarily harm performance.
- Demonstration of cyclical learning rates on ResNets, Stochastic Depth networks, and DenseNets on CIFAR-10/CIFAR-100, and on ImageNet with AlexNet and GoogLeNet.
- A simple 'LR range test' procedure for estimating reasonable minimum and maximum learning rate boundaries from one short training run.

## Method
The author introduces triangular, triangular2, and exp_range cyclical learning rate policies that vary the learning rate linearly or exponentially between a base and maximum bound over a specified cycle length (stepsize), and proposes estimating these bounds via a short 'LR range test' run where the learning rate increases linearly for a few epochs while accuracy is plotted. These policies were implemented in Caffe and Torch 7 and compared against fixed and exponentially-decaying learning rate baselines, as well as against adaptive learning rate methods (Nesterov, Adam, RMSprop, AdaGrad, AdaDelta), on CIFAR-10, CIFAR-100, and ImageNet with various architectures.

## Limitations (as stated by the authors)
This work has not explored the full range of applications for cyclic learning rate methods; the authors plan to determine if equivalent policies work for training different architectures, such as recurrent neural networks, and believe a theoretical analysis is needed for improved understanding (Conclusions).

## Conclusions
The authors conclude that cyclical learning rate policies, combined with a short LR range test to estimate boundary values, provide near-optimal classification results often in fewer iterations, with substantial performance improvements across a range of architectures and essentially no additional computational expense compared to adaptive methods.

## Claims
- `c1` *finding, reported-statistic*: Training CIFAR-10 with the CLR method reaches the same final accuracy as the fixed-rate baseline in far fewer iterations. Evidence: "it is possible to fully train the network using the CLR method instead of tuning (red curve) within 25,000 iterations and attain the same accuracy" (Section 1)
- `c2` *finding, reported-statistic*: Both increasing and decreasing the learning rate are essential to the benefits CLR provides, as shown by a decay-only policy performing worse. Evidence: "providing evidence that both increasing and decreasing the learning rate are essential for the benefits of the CLR method" (Section 4.1.1)
- `c3` *recommendation, qualitative*: A good setting for stepsize is 2 to 10 times the number of iterations in an epoch. Evidence: "experiments show that it often is good to set stepsize equal to 2 - 10 times the number of iterations in an epoch" (Section 3.2)
- `c4` *recommendation, qualitative*: Running CLR for at least 3 cycles trains the network most of the way, and 4 or more cycles achieves even better performance, with stopping best done at the end of a cycle. Evidence: "Experiments show that replacing each step of a constant learning rate with at least 3 cycles trains the network weights most of the way and running for 4 or more cycles will achieve even better performance" (Section 3.2)
- `c5` *definition, argued*: The LR range test estimates reasonable learning rate boundaries by running the model for a few epochs while linearly increasing the learning rate. Evidence: "It is a LR range test; run your model for several epochs while letting the learning rate increase linearly between low and high LR values" (Section 3.3)
- `c6` *finding, reported-statistic*: On batch-normalized sigmoid CIFAR-10 architecture, CLR substantially outperforms a fixed learning rate. Evidence: "the final accuracy for the fixed learning rate (60.8%) is substantially lower than the cyclical learning rate final accuracy (72.2%)" (Section 4.1.2)
- `c7` *finding, qualitative*: CLR combined with adaptive learning rate methods can reach the same accuracy as fixed-rate training in fewer iterations, though benefits vary by method. Evidence: "the benefits from CLR are sometimes reduced, but CLR can still valuable as it sometimes provides benefit at essentially no cost" (Section 4.1.1)
- `c8` *finding, reported-statistic*: CLR improves accuracy for ResNets, Stochastic Depth networks, and DenseNets on CIFAR-10 and CIFAR-100 compared to fixed learning rates. Evidence: "The results from all of these experiments show similar or better accuracy performance when using CLR versus using a fixed learning rate" (Section 4.1.2)

## Concepts
_No concepts linked yet._

## Challenges
_No challenges linked yet._

## Related work in this knowledge base
- Cites: [[papers/ioffe2015batchnormalization-ram22t]], [[papers/kingma2014adammethod-nva5f4]]
- *compares-against* Loshchilov and Hutter, Sgdr: Stochastic gradient descent with restarts, arXiv:1608.03983, 2016 (not in this knowledge base)
- *contradicts* Schaul et al., No more pesky learning rates, arXiv:1206.1106, 2012 (not in this knowledge base)

## Notes

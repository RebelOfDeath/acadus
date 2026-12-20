---
schema_version: 2
paper_id: ioffe2015batchnormalization-ram22t
source_ids:
  arxiv: '1502.03167'
  openalex: W1836465849
title: 'Batch Normalization: Accelerating Deep Network Training by Reducing Internal Covariate Shift'
authors:
- Sergey Ioffe
- Christian Szegedy
affiliations:
- Google Inc., USA
year: 2015
venue: arXiv
url: https://arxiv.org/abs/1502.03167
abstract: 'Training Deep Neural Networks is complicated by the fact that the distribution of each layer''s inputs changes during training, as the parameters of the previous layers change. This slows down the training by requiring lower learning rates and careful parameter initialization, and makes it notoriously hard to train models with saturating nonlinearities. We refer to this phenomenon as internal covariate shift, and address the problem by normalizing layer inputs. Our method draws its strength from making normalization a part of the model architecture and performing the normalization for each training mini-batch. Batch Normalization allows us to use much higher learning rates and be less careful about initialization. It also acts as a regularizer, in some cases eliminating the need for Dropout. Applied to a state-of-the-art image classification model, Batch Normalization achieves the same accuracy with 14 times fewer training steps, and beats the original model by a significant margin. Using an ensemble of batch-normalized networks, we improve upon the best published result on ImageNet classification: reaching 4.9% top-5 validation error (and 4.8% test error), exceeding the accuracy of human raters.'
tags: []
reading:
  status: unread
  added_at: 2026-10-04
  read_at: null
  priority: null
concepts:
- slug: dropout
  relation: evaluates
  evidence: it also acts as a regularizer, in some cases eliminating the need for Dropout.
  location: Abstract
challenges: []
claims:
- id: ioffe2015batchnormalization-ram22t#c1
  kind: definition
  text: The paper defines Internal Covariate Shift as the change in the distribution of network activations due to changing parameters during training.
  strength: argued
  evidence: We define _Internal Covariate Shift_ as the change in the distribution of network activations due to the change in network parameters during training.
  location: Section 2
- id: ioffe2015batchnormalization-ram22t#c2
  kind: finding
  text: Applying Batch Normalization to a state-of-the-art ImageNet model achieves the same accuracy with 14 times fewer training steps.
  strength: reported-statistic
  evidence: Applied to a state-of-the-art image classification model, Batch Normalization achieves the same accuracy with 14 times fewer training steps, and beats the original model by a significant margin.
  location: Abstract
- id: ioffe2015batchnormalization-ram22t#c3
  kind: finding
  text: An ensemble of batch-normalized networks improves upon the best published ImageNet classification result.
  strength: reported-statistic
  evidence: 'Using an ensemble of batchnormalized networks, we improve upon the best published result on ImageNet classification: reaching 4.9% top-5 validation error'
  location: Abstract
- id: ioffe2015batchnormalization-ram22t#c4
  kind: recommendation
  text: The BN transform should be inserted immediately before the nonlinearity rather than normalizing the raw layer input.
  strength: argued
  evidence: We add the BN transform immediately before the nonlinearity, by normalizing x = W u+b.
  location: Section 3.2
- id: ioffe2015batchnormalization-ram22t#c5
  kind: finding
  text: Batch-normalized networks trained with sigmoid nonlinearities can be trained successfully, unlike their non-normalized counterparts which fail to learn.
  strength: reported-statistic
  evidence: Without Batch Normalization, Inception with sigmoid never achieves better than 1/1000 accuracy.
  location: Section 4.2.2
- id: ioffe2015batchnormalization-ram22t#c6
  kind: finding
  text: Increasing the learning rate further for batch-normalized networks (BN-x30) leads to a higher final accuracy than BN-x5.
  strength: reported-statistic
  evidence: It reaches 74.8% after 6·10<sup>6</sup> steps, i.e. 5 times fewer steps than required by Inception to reach 72.2%.
  location: Section 4.2.2
- id: ioffe2015batchnormalization-ram22t#c7
  kind: hypothesis
  text: Batch Normalization may lead layer Jacobians to have singular values close to 1, which is beneficial for training.
  strength: argued
  evidence: We further conjecture that Batch Normalization may lead the layer Jacobians to have singular values close to 1, which is known to be beneficial for training
  location: Section 3.3
- id: ioffe2015batchnormalization-ram22t#c8
  kind: finding
  text: The BN-Inception ensemble reaches a 4.9% top-5 validation error and 4.82% test error on ImageNet.
  strength: reported-statistic
  evidence: Here we report a top-5 validation error of 4.9%, and test error of 4.82% (according to the ILSVRC server).
  location: Section 4.2.3
related_work: []
mentions:
- citation_text: Szegedy, Christian, Liu, Wei, Jia, Yangqing, Sermanet, Pierre, Reed, Scott, Anguelov, Dragomir, Erhan, Dumitru, Vanhoucke, Vincent, and Rabinovich, Andrew. Going deeper with convolutions. CoRR, abs/1409.4842, 2014.
  doi: null
  arxiv: '1409.4842'
  title: Going deeper with convolutions
  relation: extends
  evidence: We applied Batch Normalization to a new variant of the Inception network (Szegedy et al., 2014), trained on the ImageNet classification task
  location: Section 4.2
- citation_text: 'He, K., Zhang, X., Ren, S., and Sun, J. Delving Deep into Rectifiers: Surpassing Human-Level Performance on ImageNet Classification. ArXiv e-prints, February 2015.'
  doi: null
  arxiv: null
  title: 'Delving Deep into Rectifiers: Surpassing Human-Level Performance on ImageNet Classification'
  relation: compares-against
  evidence: The current reported best results on the ImageNet Large Scale Visual Recognition Competition are reached by the Deep Image ensemble of traditional models (Wu et al., 2015) and the ensemble model of (He et al., 2015).
  location: Section 4.2.3
- citation_text: 'Wu, Ren, Yan, Shengen, Shan, Yi, Dang, Qingqing, and Sun, Gang. Deep image: Scaling up image recognition, 2015.'
  doi: null
  arxiv: null
  title: 'Deep image: Scaling up image recognition'
  relation: compares-against
  evidence: The current reported best results on the ImageNet Large Scale Visual Recognition Competition are reached by the Deep Image ensemble of traditional models (Wu et al., 2015)
  location: Section 4.2.3
- citation_text: 'Gülçehre, Çaglar and Bengio, Yoshua. Knowledge matters: Importance of prior information for optimization. CoRR, abs/1301.4083, 2013.'
  doi: null
  arxiv: '1301.4083'
  title: 'Knowledge matters: Importance of prior information for optimization'
  relation: compares-against
  evidence: Interestingly, our method bears similarity to the standardization layer of (Gülçehre & Bengio, 2013), though the two methods stem from very different goals, and perform different tasks.
  location: Section 5
claim_links: []
cites: []
cited_by_count_external: 24084
extraction:
  status: full
  text_source: arxiv
  text_hash: sha256:48eff67a686e824928b98adfb6d2361f1c5d708e0e4910b600b2d2d8d788513b
  stages:
    acquire:
      version: acquire-2
      at: 2026-10-04T13:33:51Z
      input: a247336ceed8
    card:
      version: card-dbfe82
      at: 2026-10-04T13:35:17Z
      input: sha256:48eff67a686e824928b98adfb6d2361f1c5d708e0e4910b600b2d2d8d788513b
    links:
      version: links-1
      at: 2026-10-04T13:38:29Z
      citations: full
human_reviewed: false
---

## Paper details
- **Authors:** Sergey Ioffe, Christian Szegedy
- **Affiliations:** Google Inc., USA
- **Published:** arXiv, 2015
- **Read the paper:** [arxiv.org/abs/1502.03167](https://arxiv.org/abs/1502.03167)
- **Text:** full text (arxiv)

## Summary
The paper identifies 'internal covariate shift'—the change in the distribution of layer inputs during training caused by changing parameters in preceding layers—as a key factor slowing down deep network training. It proposes Batch Normalization, a technique that normalizes layer inputs using mini-batch statistics and makes this normalization part of the differentiable model architecture. Applied to a state-of-the-art ImageNet classification model, Batch Normalization matches baseline accuracy with far fewer training steps and, via an ensemble, achieves a new best top-5 error on ImageNet.

**Contributions**
- Introduces Internal Covariate Shift as a named phenomenon impeding deep network training and proposes reducing it via normalization.
- Proposes Batch Normalization, a differentiable normalization transform using mini-batch statistics with learned scale and shift parameters, that can be inserted into the network architecture.
- Shows Batch Normalization allows much higher learning rates, less careful initialization, and can reduce or eliminate the need for Dropout.
- Demonstrates Batch Normalization applied to a state-of-the-art ImageNet model matches accuracy with 14x fewer training steps and exceeds the original model's accuracy.
- Achieves a new best ImageNet top-5 result using an ensemble of batch-normalized networks, exceeding human-rater accuracy.

## Method
The authors normalize each scalar activation to zero mean and unit variance using statistics computed over each mini-batch, then apply learned per-activation scale and shift parameters (gamma, beta) to preserve representational capacity, backpropagating gradients through the normalization. They validate the approach on a simple MNIST network to study internal covariate shift, and on a modified Inception network trained on ImageNet, comparing training speed and accuracy with and without Batch Normalization and various accompanying hyperparameter changes.

## Limitations (as stated by the authors)
Not stated by the authors.

## Conclusions
The authors claim that normalizing internal activations of a network, incorporated directly into the architecture and computed per mini-batch, dramatically accelerates deep network training while preserving representational capacity. They conclude that this yields substantial speedups and state-of-the-art accuracy on ImageNet, including surpassing prior best results and human-rater performance when using an ensemble of batch-normalized networks.

## Claims
- `c1` *definition, argued*: The paper defines Internal Covariate Shift as the change in the distribution of network activations due to changing parameters during training. Evidence: "We define _Internal Covariate Shift_ as the change in the distribution of network activations due to the change in network parameters during training." (Section 2)
- `c2` *finding, reported-statistic*: Applying Batch Normalization to a state-of-the-art ImageNet model achieves the same accuracy with 14 times fewer training steps. Evidence: "Applied to a state-of-the-art image classification model, Batch Normalization achieves the same accuracy with 14 times fewer training steps, and beats the original model by a significant margin." (Abstract)
- `c3` *finding, reported-statistic*: An ensemble of batch-normalized networks improves upon the best published ImageNet classification result. Evidence: "Using an ensemble of batchnormalized networks, we improve upon the best published result on ImageNet classification: reaching 4.9% top-5 validation error" (Abstract)
- `c4` *recommendation, argued*: The BN transform should be inserted immediately before the nonlinearity rather than normalizing the raw layer input. Evidence: "We add the BN transform immediately before the nonlinearity, by normalizing x = W u+b." (Section 3.2)
- `c5` *finding, reported-statistic*: Batch-normalized networks trained with sigmoid nonlinearities can be trained successfully, unlike their non-normalized counterparts which fail to learn. Evidence: "Without Batch Normalization, Inception with sigmoid never achieves better than 1/1000 accuracy." (Section 4.2.2)
- `c6` *finding, reported-statistic*: Increasing the learning rate further for batch-normalized networks (BN-x30) leads to a higher final accuracy than BN-x5. Evidence: "It reaches 74.8% after 6·10<sup>6</sup> steps, i.e. 5 times fewer steps than required by Inception to reach 72.2%." (Section 4.2.2)
- `c7` *hypothesis, argued*: Batch Normalization may lead layer Jacobians to have singular values close to 1, which is beneficial for training. Evidence: "We further conjecture that Batch Normalization may lead the layer Jacobians to have singular values close to 1, which is known to be beneficial for training" (Section 3.3)
- `c8` *finding, reported-statistic*: The BN-Inception ensemble reaches a 4.9% top-5 validation error and 4.82% test error on ImageNet. Evidence: "Here we report a top-5 validation error of 4.9%, and test error of 4.82% (according to the ILSVRC server)." (Section 4.2.3)

## Concepts
- [[concepts/dropout|Dropout]]: *evaluates*. "it also acts as a regularizer, in some cases eliminating the need for Dropout." (Abstract)

## Challenges
_No challenges linked yet._

## Related work in this knowledge base
- *extends* Szegedy, Christian, Liu, Wei, Jia, Yangqing, Sermanet, Pierre, Reed, Scott, Anguelov, Dragomir, Erhan, Dumitru, Vanhoucke, Vincent, and Rabinovich, Andrew. Going deeper with convolutions. CoRR, abs/1409.4842, 2014. (not in this knowledge base)
- *compares-against* He, K., Zhang, X., Ren, S., and Sun, J. Delving Deep into Rectifiers: Surpassing Human-Level Performance on ImageNet Classification. ArXiv e-prints, February 2015. (not in this knowledge base)
- *compares-against* Wu, Ren, Yan, Shengen, Shan, Yi, Dang, Qingqing, and Sun, Gang. Deep image: Scaling up image recognition, 2015. (not in this knowledge base)
- *compares-against* Gülçehre, Çaglar and Bengio, Yoshua. Knowledge matters: Importance of prior information for optimization. CoRR, abs/1301.4083, 2013. (not in this knowledge base)

## Notes

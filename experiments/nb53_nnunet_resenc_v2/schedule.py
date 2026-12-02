"""The nnU-Net 2.4.1 polynomial schedule with a PyTorch 2.10-compatible API."""


class EpochPolynomial:
    def __init__(self, optimizer, initial_lr, max_epochs, exponent=0.9):
        self.optimizer = optimizer
        self.initial_lr = initial_lr
        self.max_epochs = max_epochs
        self.exponent = exponent

    def step(self, epoch):
        if not 0 <= epoch < self.max_epochs: raise ValueError('Epoch outside original schedule')
        value = self.initial_lr * (1 - epoch / self.max_epochs) ** self.exponent
        for group in self.optimizer.param_groups: group['lr'] = value

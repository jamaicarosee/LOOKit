"""Experimental text transform; vocabulary fitted only on training records."""
import re
from sklearn.base import BaseEstimator, TransformerMixin
from .preprocessing import normalize

class EntityMasker(BaseEstimator, TransformerMixin):
    def __init__(self, vocabulary=()):
        self.vocabulary = vocabulary

    def fit(self, X, y=None):
        terms = sorted({normalize(t) for t in self.vocabulary if t and len(normalize(t)) >= 4}, key=lambda t: (-len(t), t))
        self.pattern_ = re.compile(r'(?<!\w)(?:' + '|'.join(map(re.escape, terms)) + r')(?!\w)') if terms else None
        return self

    def transform(self, X):
        return [self.pattern_.sub(' entitytoken ', normalize(t)) if self.pattern_ else normalize(t) for t in X]

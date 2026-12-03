"""Soft routing over the unchanged 21-intent taxonomy."""
import numpy as np
from sklearn.base import BaseEstimator, ClassifierMixin
from sklearn.linear_model import LogisticRegression
from sklearn.utils.validation import check_is_fitted
from .feature_extractor import build_features


def domain(intent):
    if intent in ('unsupported', 'out_of_scope'): return 'rejection'
    if intent in ('staff_directory_open', 'floor_view', 'map_return') or intent.startswith('navigation_'): return 'control'
    if intent.startswith('staff_'): return 'staff'
    if intent.startswith('location_'): return 'location'
    raise ValueError(intent)


class HierarchicalClassifier(ClassifierMixin, BaseEstimator):
    def __init__(self, C=5, class_weight=None):
        self.C = C
        self.class_weight = class_weight

    def _model(self):
        return LogisticRegression(C=self.C, class_weight=self.class_weight, max_iter=1000, random_state=42)

    def fit(self, X, y):
        y = np.asarray(y)
        d = np.array([domain(i) for i in y])
        self.features_ = build_features()
        z = self.features_.fit_transform(X)
        self.router_ = self._model().fit(z, d)
        self.heads_ = {k: self._model().fit(z[d == k], y[d == k]) for k in self.router_.classes_}
        self.classes_ = np.unique(y)
        return self

    def predict_proba(self, X):
        check_is_fitted(self, 'classes_')
        z = self.features_.transform(X)
        p = self.router_.predict_proba(z)
        out = np.zeros((z.shape[0], len(self.classes_)))
        for j, k in enumerate(self.router_.classes_):
            h = self.heads_[k]
            idx = np.searchsorted(self.classes_, h.classes_)
            out[:, idx] = p[:, j, None] * h.predict_proba(z)
        return out

    def predict(self, X):
        return self.classes_[self.predict_proba(X).argmax(axis=1)]

    def predict_domain(self, X):
        return self.router_.predict(self.features_.transform(X))

from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.pipeline import FeatureUnion
from .preprocessing import normalize

def build_features():
    return FeatureUnion([
        ('word', TfidfVectorizer(preprocessor=normalize, lowercase=False, ngram_range=(1, 2), token_pattern=r"(?u)\b\w[\w'-]*\b", sublinear_tf=True)),
        ('char', TfidfVectorizer(preprocessor=normalize, lowercase=False, analyzer='char_wb', ngram_range=(3, 5), sublinear_tf=True)),
    ])

import hashlib
import json
from pathlib import Path
import joblib
import sklearn
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline
from sklearn.utils.validation import check_is_fitted
from ..config import INTENTS, MODEL_ROOT
from ..schemas import Prediction
from .feature_extractor import build_features

def build_pipeline():
    return Pipeline([('features', build_features()), ('classifier', LogisticRegression(max_iter=1000, random_state=42))])

class ModelUnavailable(RuntimeError):
    pass

class IntentClassifier:
    def __init__(self, pipeline):
        check_is_fitted(pipeline)
        self.pipeline = pipeline

    def predict(self, text):
        scores = self.pipeline.predict_proba([text])[0]
        index = scores.argmax()
        return Prediction(str(self.pipeline.classes_[index]), float(scores[index]))

    @classmethod
    def load(cls, root=MODEL_ROOT):
        # root must be a deployment-controlled directory, never a request parameter.
        try:
            root = Path(root).resolve()
            artifact = root / 'intent_pipeline.joblib'
            metadata = json.loads((root / 'model_metadata.json').read_text())
            if artifact.resolve().parent != root or metadata['sklearn_version'] != sklearn.__version__:
                raise ValueError('Invalid artifact location or version')
            if hashlib.sha256(artifact.read_bytes()).hexdigest() != metadata['sha256']:
                raise ValueError('Artifact checksum mismatch')
            pipeline = joblib.load(artifact)
            if set(pipeline.classes_) != INTENTS:
                raise ValueError('Unexpected intent taxonomy')
            return cls(pipeline)
        except Exception as exc:
            raise ModelUnavailable('Trusted model unavailable') from exc

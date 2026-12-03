from dataclasses import dataclass

@dataclass(frozen=True)
class Record:
    id: str
    name: str
    category: str = 'location'
    kind: str = 'room'
    code: str = ''
    building: str = ''
    floor: int | None = None
    aliases: tuple[str, ...] = ()
    position: str = ''
    department: str = ''

@dataclass(frozen=True)
class Prediction:
    intent: str
    probability: float

@dataclass(frozen=True)
class Candidate:
    record: Record
    score: float

@dataclass(frozen=True)
class Entities:
    subject: str
    floor: int | None = None
    building: str = ''
    conflict: bool = False

@dataclass(frozen=True)
class Result:
    status: str
    language: str
    prediction: Prediction | None = None
    entities: Entities | None = None
    candidates: tuple[Candidate, ...] = ()
    reason: str = ''

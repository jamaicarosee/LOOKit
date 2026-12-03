from dataclasses import dataclass

@dataclass(frozen=True)
class MatchCard:
    id: str
    category: str
    name: str
    code: str = ''
    building: str = ''
    floor: int | None = None
    position: str = ''
    department: str = ''

@dataclass(frozen=True)
class NarrativeResponse:
    status: str
    language: str
    message: str
    matches: tuple[MatchCard, ...] = ()

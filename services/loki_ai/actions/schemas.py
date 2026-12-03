from typing import Literal
from pydantic import BaseModel, Field, ConfigDict, field_validator, model_validator

class CommandRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    query: str = Field(min_length=2,max_length=200)
    input_mode: Literal['text','voice'] = 'text'
    preferred_language: Literal['en','fil','taglish'] = 'en'
    @field_validator('query')
    @classmethod
    def clean(cls,v):
        v=v.strip()
        if len(v)<2: raise ValueError('Empty command')
        return v

class Action(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal['SHOW_LOCATION','OPEN_STAFF_PROFILE','SET_ORIGIN','SET_DESTINATION','START_NAVIGATION','SHOW_FLOOR','OPEN_STAFF_DIRECTORY','RETURN_TO_MAP','SHOW_SEARCH_RESULTS','REQUEST_CLARIFICATION','NO_ACTION']
    payload: dict = Field(default_factory=dict)

    @model_validator(mode='after')
    def validate_payload(self):
        p=self.payload
        if self.type in {'SHOW_LOCATION','SET_ORIGIN','SET_DESTINATION'}:
            valid=set(p)=={'location_id'} and isinstance(p['location_id'],str) and 0<len(p['location_id'])<=200
        elif self.type=='SHOW_FLOOR':
            valid=set(p)=={'floor'} and type(p['floor']) is int and 1<=p['floor']<=6
        elif self.type=='OPEN_STAFF_PROFILE':
            staff=p.get('staff')
            allowed={'id','name','position','office','secondaryPosition','secondaryOffice','groups','section','office_location_id','officeLocationId','room_code'}
            valid=set(p)=={'staff'} and isinstance(staff,dict) and set(staff)<=allowed and isinstance(staff.get('name'),str) and bool(staff['name'].strip()) and type(staff.get('id')) in (str,int) and (staff.get('room_code') is None or isinstance(staff['room_code'],str))
        else:
            valid=not p
        if not valid: raise ValueError('Invalid action payload')
        return self

class CommandMatch(BaseModel):
    id: str
    name: str
    category: Literal['location','staff']

class CommandResponse(BaseModel):
    provider: Literal['loki']='loki'
    status: Literal['interpreted','conversation','clarification','unsupported','blocked','auth_required','staff_unavailable','service_unavailable','no_match']
    language: Literal['en','fil','taglish']='en'
    query_language: Literal['en','fil','taglish']='en'
    message: str
    action: Action
    matches: list[CommandMatch]=Field(default_factory=list,max_length=10)
    requires_confirmation: bool=False

    @model_validator(mode='after')
    def validate_status(self):
        if self.requires_confirmation != (self.action.type=='START_NAVIGATION'):
            raise ValueError('Invalid confirmation state')
        if self.status!='interpreted' and self.action.type not in {'NO_ACTION','REQUEST_CLARIFICATION'}:
            raise ValueError('Invalid executable status')
        return self

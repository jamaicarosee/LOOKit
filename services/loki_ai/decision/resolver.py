from .confidence import thresholds

NO_ENTITY = {'navigation_cancel','navigation_start','map_return','staff_directory_open'}
LIST_INTENTS = {'location_list','staff_list','floor_view'}

def resolve(prediction, candidates, entities, *, voice=False):
    minimum,strong,margin = thresholds(voice)
    if prediction.intent in {'unsupported','out_of_scope'}:
        return 'unsupported'
    if prediction.probability < minimum or entities.conflict:
        return 'clarification'
    if prediction.intent == 'floor_view' and (entities.floor is None or not entities.building):
        return 'clarification'
    if prediction.intent in NO_ENTITY:
        return 'interpreted' # not permission to execute
    if not candidates:
        return 'no_match'
    if candidates[0].score < strong:
        return 'clarification'
    if prediction.intent not in LIST_INTENTS and len(candidates)>1 and candidates[0].score-candidates[1].score < margin:
        return 'clarification'
    return 'interpreted'

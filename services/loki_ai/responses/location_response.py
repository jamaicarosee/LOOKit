def location_message(intent, card, t):
    if intent == 'location_floor':
        return t['floor'].format(name=card.name, floor=card.floor) if card.floor is not None else t['missing_floor'].format(name=card.name)
    if intent == 'location_building':
        return t['building'].format(name=card.name, building=card.building) if card.building else t['missing_building'].format(name=card.name)
    if intent == 'location_directions':
        return t['directions'].format(name=card.name)
    if intent == 'navigation_set_origin':
        return t['origin'].format(name=card.name)
    if intent == 'location_identification' and card.code:
        return t['identification'].format(name=card.name, code=card.code)
    if card.building and card.floor is not None:
        return t['where_full'].format(name=card.name, building=card.building, floor=card.floor)
    if card.building:
        return t['building'].format(name=card.name, building=card.building)
    if card.floor is not None:
        return t['floor'].format(name=card.name, floor=card.floor)
    return t['found'].format(name=card.name)

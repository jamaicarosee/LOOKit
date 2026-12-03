def staff_message(intent, card, t):
    if intent == 'staff_position':
        return t['position'].format(name=card.name, position=card.position) if card.position else t['missing_position'].format(name=card.name)
    if intent == 'staff_department':
        return t['department'].format(name=card.name, department=card.department) if card.department else t['missing_department'].format(name=card.name)
    if intent == 'staff_where':
        # Phase 3 Record has no verified office ID/name association.
        return t['staff_office_unavailable'].format(name=card.name)
    if card.position:
        return t['position'].format(name=card.name, position=card.position)
    return t['found'].format(name=card.name)

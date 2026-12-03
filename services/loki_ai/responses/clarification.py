def clarification_message(cards, templates):
    return templates['choose'] if cards else templates['clarification']

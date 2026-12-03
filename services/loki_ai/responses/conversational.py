from ..nlp.preprocessing import normalize
from .schemas import NarrativeResponse

GROUPS = {
 'hello': {'hi','hello','hey','hi loki','hello loki','good morning','good afternoon','good evening','kumusta','kamusta','magandang umaga'},
 'thanks': {'thanks','thank you','thank you loki','salamat','salamat po'},
 'help': {'what can you do','who are you','ano ang kaya mo','sino ka'},
}
MESSAGES = {
 'en': ('Hello! I am Loki, your campus assistant. How can I help?','You are welcome!','I am Loki AI. I can help you find campus locations and authorized staff information.'),
 'fil': ('Kumusta! Ako si Loki, ang iyong katuwang sa campus. Paano ako makakatulong?','Walang anuman!','Ako si Loki AI. Makakatulong ako sa paghahanap ng lugar at awtorisadong impormasyon ng kawani.'),
 'taglish': ('Hello! Ako si Loki, ang campus assistant mo. How can I help?','Walang anuman!','Ako si Loki AI. Makakatulong ako sa campus locations at authorized staff information.'),
}
def conversational(query, language):
    for i, terms in enumerate(GROUPS.values()):
        if normalize(query) in terms:
            return NarrativeResponse('conversation',language,MESSAGES[language][i])
    return None

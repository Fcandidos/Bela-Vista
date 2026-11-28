"""Declaração das ferramentas do Elo. A execução acontece no navegador (elo-voice.js), onde estão os dados do negócio."""

TOOL_NAMES = {"consultar_negocio", "verificar_disponibilidade", "listar_reservas", "preparar_reserva", "trocar_assistente", "previsao_tempo", "alternar_rosto"}


def build_tool_declarations(types):
    S = types.Schema
    T = types.Type
    return [
        types.FunctionDeclaration(
            name="consultar_negocio",
            description="Responde perguntas de gestão do Recanto Bela Vista: faturamento, lucro, despesas, pagamentos pendentes, próximas reservas, melhores clientes, projeção anual, etc.",
            parameters=S(type=T.OBJECT, properties={
                "pergunta": S(type=T.STRING, description="A pergunta do usuário em português, ex.: 'quanto faturei esse mês' ou '3 maiores despesas'."),
            }, required=["pergunta"]),
        ),
        types.FunctionDeclaration(
            name="verificar_disponibilidade",
            description="Informa se uma data está livre ou já reservada no espaço.",
            parameters=S(type=T.OBJECT, properties={
                "data": S(type=T.STRING, description="Data no formato AAAA-MM-DD."),
            }, required=["data"]),
        ),
        types.FunctionDeclaration(
            name="listar_reservas",
            description="Lista reservas, opcionalmente filtradas por período, nome do cliente ou status. Devolve no máximo 15.",
            parameters=S(type=T.OBJECT, properties={
                "de": S(type=T.STRING, description="Data inicial AAAA-MM-DD (opcional)."),
                "ate": S(type=T.STRING, description="Data final AAAA-MM-DD (opcional)."),
                "nome": S(type=T.STRING, description="Parte do nome do cliente (opcional)."),
                "status": S(type=T.STRING, description="confirmada, pendente ou cancelada (opcional)."),
            }),
        ),
        types.FunctionDeclaration(
            name="preparar_reserva",
            description="Abre na tela a ficha de Nova Reserva já preenchida para a pessoa conferir e salvar. Só chame depois de a pessoa confirmar os dados em voz. Não salva a reserva.",
            parameters=S(type=T.OBJECT, properties={
                "nome": S(type=T.STRING, description="Nome do cliente."),
                "telefone": S(type=T.STRING, description="Telefone com DDD."),
                "data": S(type=T.STRING, description="Data do evento AAAA-MM-DD."),
                "tipo": S(type=T.STRING, description="Aniversário, Casamento, Formatura, Confraternização, Batizado ou Outro."),
                "hora_inicio": S(type=T.STRING, description="Horário de início HH:MM."),
                "hora_fim": S(type=T.STRING, description="Horário de término HH:MM."),
                "total": S(type=T.NUMBER, description="Valor total do evento em reais."),
                "sinal": S(type=T.NUMBER, description="Sinal já pago em reais (0 se não houver)."),
                "observacao": S(type=T.STRING, description="Observação opcional."),
            }, required=["nome", "data"]),
        ),
        types.FunctionDeclaration(
            name="trocar_assistente",
            description="Passa a conversa para a outra assistente (Elo <-> Maya). Só chame quando a pessoa pedir claramente para trocar.",
            parameters=S(type=T.OBJECT, properties={
                "quem": S(type=T.STRING, description="'elo' ou 'maya'."),
            }, required=["quem"]),
        ),
        types.FunctionDeclaration(
            name="previsao_tempo",
            description="Previsão do tempo (temperatura mínima/máxima e chance de chuva) para uma data nos próximos 16 dias, na cidade configurada do Recanto. Útil para festas ao ar livre.",
            parameters=S(type=T.OBJECT, properties={
                "data": S(type=T.STRING, description="Data AAAA-MM-DD (vazio = hoje)."),
            }),
        ),
        types.FunctionDeclaration(
            name="alternar_rosto",
            description="Mostra o seu rosto (humanoide de partículas) na tela, ou volta para a esfera de partículas.",
            parameters=S(type=T.OBJECT, properties={
                "ativo": S(type=T.BOOLEAN, description="true = mostrar o rosto; false = voltar para a esfera."),
            }),
        ),
    ]

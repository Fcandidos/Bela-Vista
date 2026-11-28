"""Declaração das ferramentas do Elo. A execução acontece no navegador (elo-voice.js), onde estão os dados do negócio."""

TOOL_NAMES = {"consultar_negocio", "verificar_disponibilidade", "listar_reservas", "preparar_reserva", "trocar_assistente", "previsao_tempo", "alternar_rosto", "mostrar_na_tela", "fechar_cards", "resumo_mes", "listar_despesas", "abrir_tela", "proximos_eventos", "pagamentos_pendentes", "detalhe_reserva", "resumo_ano", "relatorio_periodo", "ver_checklist", "ver_whatsapp", "ver_usuarios", "ver_logs", "ver_sessoes", "ver_mapa_acessos", "modo_microfone", "alternar_camera"}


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
        types.FunctionDeclaration(
            name="mostrar_na_tela",
            description="Mostra na tela um card com qualquer informação ou relatório que você monte (títulos, um destaque e até 10 linhas rótulo/valor). Use para dados que as outras ferramentas não exibem sozinhas.",
            parameters=S(type=T.OBJECT, properties={
                "titulo": S(type=T.STRING, description="Título do card."),
                "categoria": S(type=T.STRING, description="Tema curto, ex.: Relatório, Clientes, Agenda."),
                "tag": S(type=T.STRING, description="Etiqueta pequena no canto, ex.: Novembro 2026."),
                "destaque": S(type=T.STRING, description="Número ou palavra principal, ex.: 'R$ 12.400'."),
                "legenda": S(type=T.STRING, description="Legenda curta ao lado do destaque."),
                "itens": S(type=T.ARRAY, description="Até 10 linhas.", items=S(type=T.OBJECT, properties={
                    "rotulo": S(type=T.STRING), "valor": S(type=T.STRING)})),
                "leitura": S(type=T.STRING, description="Uma frase de conclusão, opcional."),
            }, required=["titulo"]),
        ),
        types.FunctionDeclaration(
            name="fechar_cards",
            description="Fecha o card que está na tela. Use quando pedirem para fechar, tirar ou limpar.",
            parameters=S(type=T.OBJECT, properties={}),
        ),
        types.FunctionDeclaration(
            name="resumo_mes",
            description="Resumo financeiro de um mês do ano atual: reservas, receita prevista, recebido, a receber, despesas e lucro. Abre o card na tela.",
            parameters=S(type=T.OBJECT, properties={
                "mes": S(type=T.INTEGER, description="Mês de 1 a 12 (vazio = mês atual)."),
            }),
        ),
        types.FunctionDeclaration(
            name="listar_despesas",
            description="Lista as despesas de um mês e/ou de uma categoria (Água, Energia, Limpeza, Manutenção, Funcionários, Marketing, Outros). Abre o card na tela.",
            parameters=S(type=T.OBJECT, properties={
                "mes": S(type=T.INTEGER, description="Mês de 1 a 12 (vazio = ano todo)."),
                "categoria": S(type=T.STRING, description="Categoria (opcional)."),
            }),
        ),
        types.FunctionDeclaration(
            name="abrir_tela",
            description="Abre uma tela do aplicativo.",
            parameters=S(type=T.OBJECT, properties={
                "tela": S(type=T.STRING, description="inicio, reservas, calendario, financeiro, checklist, whatsapp ou administracao."),
            }, required=["tela"]),
        ),
        types.FunctionDeclaration(
            name="proximos_eventos",
            description="Eventos (reservas) dos próximos dias, com saldo a pagar de cada um. Abre o card.",
            parameters=S(type=T.OBJECT, properties={"dias": S(type=T.INTEGER, description="Quantos dias à frente (padrão 60).")}),
        ),
        types.FunctionDeclaration(
            name="pagamentos_pendentes",
            description="Clientes com pagamento pendente e o saldo a receber de cada um. Abre o card.",
            parameters=S(type=T.OBJECT, properties={}),
        ),
        types.FunctionDeclaration(
            name="detalhe_reserva",
            description="Detalhes completos de uma reserva (datas, horário, valores, pagamentos, contato, observação). Abre o card.",
            parameters=S(type=T.OBJECT, properties={"codigo": S(type=T.STRING, description="Código, ex.: VF-026."), "nome": S(type=T.STRING, description="Parte do nome do cliente.")}),
        ),
        types.FunctionDeclaration(
            name="resumo_ano",
            description="Resultado financeiro do ano inteiro, mês a mês: receita prevista, recebido, despesas, lucro e margem (aba Financeiro). Abre o card.",
            parameters=S(type=T.OBJECT, properties={}),
        ),
        types.FunctionDeclaration(
            name="relatorio_periodo",
            description="Relatório de receita e eventos de um período (aba Relatórios). Abre o card.",
            parameters=S(type=T.OBJECT, properties={"periodo": S(type=T.STRING, description="semanal, mensal ou anual.")}),
        ),
        types.FunctionDeclaration(
            name="ver_checklist",
            description="Tarefas do checklist e o progresso. Abre o card.",
            parameters=S(type=T.OBJECT, properties={}),
        ),
        types.FunctionDeclaration(
            name="ver_whatsapp",
            description="Clientes para o retorno de 30 dias e as últimas mensagens enviadas (aba WhatsApp). Abre o card.",
            parameters=S(type=T.OBJECT, properties={}),
        ),
        types.FunctionDeclaration(
            name="ver_usuarios",
            description="Usuários, tipo, situação e quantidade de módulos liberados (só quem tem permissão). Nunca mostra senhas. Abre o card.",
            parameters=S(type=T.OBJECT, properties={}),
        ),
        types.FunctionDeclaration(
            name="ver_logs",
            description="Últimos eventos de acesso (login, logout, erros) (só quem tem permissão). Abre o card.",
            parameters=S(type=T.OBJECT, properties={"limite": S(type=T.INTEGER, description="Quantidade (até 15).")}),
        ),
        types.FunctionDeclaration(
            name="ver_sessoes",
            description="Sessões ativas e quem está online agora (só quem tem permissão). Abre o card.",
            parameters=S(type=T.OBJECT, properties={}),
        ),
        types.FunctionDeclaration(
            name="ver_mapa_acessos",
            description="De onde o sistema foi acessado, por cidade (só quem tem permissão). Abre o card.",
            parameters=S(type=T.OBJECT, properties={}),
        ),
        types.FunctionDeclaration(
            name="modo_microfone",
            description="Troca o modo do microfone: 'anti_retorno' (mic fica mudo enquanto você fala; para caixa de som) ou 'aberto' (a pessoa pode falar por cima de você; para fones).",
            parameters=S(type=T.OBJECT, properties={
                "modo": S(type=T.STRING, description="anti_retorno ou aberto."),
            }, required=["modo"]),
        ),
        types.FunctionDeclaration(
            name="alternar_camera",
            description="Liga ou desliga a câmera da pessoa (Visão Óptica). Com a câmera ligada você enxerga o que ela mostra.",
            parameters=S(type=T.OBJECT, properties={
                "ativo": S(type=T.BOOLEAN, description="true = ligar a câmera; false = desligar."),
            }),
        ),
    ]

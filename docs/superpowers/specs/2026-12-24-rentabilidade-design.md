# Aba Rentabilidade

**Por que:** saber se vale manter o salão (R$ 750 mil) ou se o dinheiro renderia mais parado.
Precisa ser simples e com visual premium. Desenho aprovado na conversa de 24/12/2026.

**Abordagens:** aba no Financeiro (escolhida); card no Início (não cabe a explicação);
simulador completo (deixa de ser simples).

**Regras**
- Lucro = recebido − despesas, pela data do evento, sem canceladas. Pendente conta o maior entre sinal e pagamentos.
- Média dos últimos 12 meses fechados, a partir do primeiro mês com dados. O mês atual não entra.
- Poupança: série 195 do Banco Central. CDB: 100% do CDI (série 4389), menos 15% de IR (mais de 2 anos).
- Ano = mês × 12, supondo que o rendimento é sacado todo mês, como o lucro do salão.
- Sem conexão com o Banco Central, usa a última taxa guardada, com a data dela.
- O veredito usa só o lucro. A valorização aparece separada, por ser estimativa.

**Decisões do construtor**
- `rentabilidade.js` único para `index.html` (celular) e `site.html` (computador).
- Valor do salão e valorização ficam no `localStorage` do aparelho; nada é gravado no Firestore.
- Usa a permissão `financeiro` que já existe.

# Tabela de preços interna

`/gestao?tab=price_table` abre uma consulta privada de 1 a 50 peças por produto e fornecedor. Os produtos ativos vêm dos cadastros de Preços & orçamentos; é possível criar um produto exclusivo da tabela. Os perfis de custos e as faixas ficam no documento privado `pricing_workbench/price_table`, através de uma API administrativa com autenticação, controle de versão e histórico de alterações. Não altera preços do catálogo público nem pedidos já fechados.

## Custos e cálculo

- A compra da peça usa o valor manual do perfil, quando informado. Caso contrário, usa a cotação ativa mais específica por quantidade para o mesmo produto e fornecedor, sem restrição de cor, tamanho ou linha. Cotações ausentes ou conflitantes impedem a sugestão.
- Mão de obra, embalagem, insumos e despesa operacional são custos por peça. Frete da compra, frete da entrega e preparação são custos do pedido, divididos pela quantidade. O custo da estampa usa largura, altura e número de estampas por peça, com o encaixe e a folha DTF de Preços & orçamentos.
- Preço unitário sugerido = custo unitário / (1 − margem da faixa − taxa de pagamento − taxa fiscal). Arredonda para cima ao centavo; o total multiplica o preço unitário arredondado pela quantidade.
- Os campos vazios são pendências; zero precisa ser informado expressamente. Se a próxima quantidade tiver preço unitário maior, essa linha fica sem sugestão e pede revisão da cotação ou da pirâmide. Faixas maiores não podem ter margem maior.

As faixas 1/3/6/11/21 peças e as margens 50/45/40/35/30% são uma proposta inicial editável. Custos e impostos não são presumidos. Uma tabela só deve ser usada para repassar valores após a revisão dos custos reais, das regras de DTF, dos tributos e da disponibilidade.

Teste: `npm run test:price-table`, `npm run test:pricing-workbench`, `npm run lint`, `npm run build`.

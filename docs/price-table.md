# Tabela de preços interna

`/gestao?tab=price_table` abre uma consulta privada de 1 a 50 peças por produto e fornecedor. Os produtos ativos vêm dos cadastros de Preços & orçamentos; é possível criar um produto exclusivo da tabela. Os perfis de custos e as faixas ficam no documento privado `pricing_workbench/price_table`, através de uma API administrativa com autenticação, controle de versão e histórico de alterações. Não altera preços do catálogo público nem pedidos já fechados.

## Custos e cálculo

- A compra da peça usa o valor manual do perfil, quando informado. Caso contrário, usa a cotação ativa mais específica por quantidade para o mesmo produto e fornecedor, sem restrição de cor, tamanho ou linha. Cotações ausentes ou conflitantes impedem a sugestão.
- Mão de obra, embalagem individual, insumos e despesa operacional são custos por peça. Frete da compra e preparação são custos do pedido. Sacolas = arredondar quantidade / 3 para cima; panfletos e adesivos = um de cada por produto. Os valores individuais continuam pendentes até serem informados; o antigo adicional combinado de R$ 3,69 não é automaticamente reaproveitado.
- O DTF é calculado pela área de cada arte (`largura × altura × estampas por peça × custo da folha / área da folha`), usando a faixa de metragem estimada pelo encaixe. Uma estampa isolada de 30 × 30 cm na folha 59 × 100 cm de R$ 65 custa aproximadamente R$ 9,92 de material, e não R$ 65 de folha inteira. O custo total de compra da folha é mostrado em Preços & orçamentos separadamente.
- O frete cobrado ao cliente vem da tabela de bairros de Joinville ou é informado manualmente. É somado uma vez ao total, inclusive acima de duas peças; a promoção de frete grátis da loja não se aplica. O custo real da entrega é informado à parte. Se for superior ao valor líquido recebido no frete após taxas, a diferença entra no custo da mercadoria. Sem custo real informado, a previsão do lucro líquido da entrega fica pendente.
- Preço unitário sugerido = custo unitário / (1 − margem da faixa − taxa de pagamento − taxa fiscal). Arredonda para cima ao centavo; o total multiplica o preço unitário arredondado pela quantidade.
- Os campos vazios são pendências; zero precisa ser informado expressamente. Se uma sacola adicional levar a um pequeno aumento do preço por peça, ele é mantido no valor anterior e a margem efetiva fica sinalizada. Se o custo da peça subir a ponto de o preço progressivo ficar abaixo do custo e das taxas, essa linha fica sem sugestão. Faixas maiores não podem ter margem maior.

## Cotações dos fornecedores enviadas em 09/12/2026

Em Preços & orçamentos → Importação e backup, **Aplicar cotações das imagens** atualiza o catálogo privado com controle de versão e histórico. ZIMM Comfort, Oversized 30.1, Suedine, Oversized Suedine e Regata já tinham as faixas das imagens. Dry Fit passa a ter cadastro próprio (22,90 na faixa de 1–9; 18,50 em 10+; 16,50 em 50+; 14,90 em 100+; 14,50 em 500+; 13,90 em 1.000+). A TIGGAS Suedine passa a 55,90 na faixa de uma peça e 27,90 em 100+, com faixa 300+ de 26,90. Oversized Suedine TIGGAS passa a 27,90 em 100+ e ganha 300+ a 26,90. A imagem de Cropped Oversized Feminino aguarda confirmação de correspondência com Boxy Feminina antes de alterar esse cadastro.

As faixas 1/3/6/11/21 peças e as margens 50/45/40/35/30% são uma proposta inicial editável. Custos e impostos não são presumidos. Uma tabela só deve ser usada para repassar valores após a revisão dos custos reais, das regras de DTF, dos tributos e da disponibilidade.

Teste: `npm run test:price-table`, `npm run test:pricing-workbench`, `npm run lint`, `npm run build`.

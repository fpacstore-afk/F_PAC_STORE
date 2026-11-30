import { Helmet } from 'react-helmet-async';
import { useLocation } from 'react-router-dom';

const titles: Record<string, string> = {
  '/': 'Streetwear com identidade',
  '/sobre': 'Sobre a F PAC',
  '/privacidade': 'Política de privacidade',
  '/termos': 'Condições de compra e uso',
  '/prime': 'Crie sua peça Prime',
  '/prime-custom': 'Crie sua peça Prime',
  '/bag': 'Minha sacola',
  '/checkout': 'Finalizar compra',
  '/tracking': 'Acompanhar pedido',
  '/account': 'Minha conta',
  '/gestao/pdv': 'PDV móvel',
  '/success': 'Pedido recebido',
  '/radio': 'Rádio F PAC',
  '/clube': 'Clube F PAC',
  '/clube-fpac': 'Clube F PAC',
  '/privacy/recovery': 'Preferências de lembretes',
};

const defaultDescription = 'Streetwear F PAC STORE para quem transforma estilo em identidade. Conheça as linhas FORCE, MARK e PRIME.';

export function RouteMetadata() {
  const { pathname } = useLocation();
  const privatePage = /^\/(gestao|admin|order|order-status|checkout|account|success|tracking|bag|privacy|aprovar-mockup)(\/|$)/.test(pathname);
  const title = titles[pathname] || (pathname.startsWith('/gestao') ? 'Gestão da loja' : pathname.startsWith('/order/') ? 'Meu pedido' : 'Streetwear com identidade');
  const canonicalPath = pathname === '/' ? '/' : pathname.replace(/\/+$/, '') || '/';
  const canonicalUrl = `https://fpacstore.com.br${canonicalPath}`;
  const pageTitle = `${title} | F PAC STORE`;

  return (
    <Helmet>
      <title>{pageTitle}</title>
      <meta name="description" content={defaultDescription} />
      <meta property="og:type" content="website" />
      <meta property="og:site_name" content="F PAC STORE" />
      <meta property="og:locale" content="pt_BR" />
      <meta property="og:title" content={pageTitle} />
      <meta property="og:description" content={defaultDescription} />
      <meta property="og:url" content={canonicalUrl} />
      <meta property="og:image" content="https://fpacstore.com.br/estampas/logo-fpac.png" />
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={pageTitle} />
      <meta name="twitter:description" content={defaultDescription} />
      <meta name="twitter:image" content="https://fpacstore.com.br/estampas/logo-fpac.png" />
      <link rel="canonical" href={canonicalUrl} />
      <meta name="robots" content={privatePage ? 'noindex, nofollow' : 'index, follow'} />
    </Helmet>
  );
}

// Official sources a scan can start from. A starting point, not a claim of
// coverage: people add their own, and a run names every source it could not
// read. Feeds are preferred where the authority publishes one, because their
// entries are dated.

export type CatalogueSource = {
  id: string;
  name: string;
  jurisdiction: string;
  /** What the authority covers, for matching a scan to it. */
  covers: string;
  url: string;
};

export const HORIZON_SOURCE_CATALOGUE: readonly CatalogueSource[] = [
  // United States
  { id: "us-federal-register", name: "Federal Register", jurisdiction: "United States", covers: "federal rules, proposed rules and notices, all sectors", url: "https://www.federalregister.gov/api/v1/documents.rss" },
  { id: "us-sec", name: "SEC press releases", jurisdiction: "United States", covers: "securities, public companies, funds, crypto assets", url: "https://www.sec.gov/news/pressreleases.rss" },
  { id: "us-ftc", name: "FTC press releases", jurisdiction: "United States", covers: "consumer protection, privacy, competition, advertising, AI", url: "https://www.ftc.gov/feeds/press-release.xml" },
  { id: "us-cfpb", name: "CFPB newsroom", jurisdiction: "United States", covers: "consumer finance, lending, payments", url: "https://www.consumerfinance.gov/about-us/newsroom/feed/" },
  { id: "us-fed", name: "Federal Reserve press releases", jurisdiction: "United States", covers: "banking supervision, monetary policy", url: "https://www.federalreserve.gov/feeds/press_all.xml" },
  { id: "us-ofac", name: "OFAC recent actions", jurisdiction: "United States", covers: "sanctions", url: "https://ofac.treasury.gov/recent-actions" },
  { id: "us-doj", name: "Department of Justice news", jurisdiction: "United States", covers: "enforcement, antitrust, corruption, fraud", url: "https://www.justice.gov/news" },
  { id: "us-fda", name: "FDA press announcements", jurisdiction: "United States", covers: "medicines, medical devices, food", url: "https://www.fda.gov/about-fda/contact-fda/stay-informed/rss-feeds/press-releases/rss.xml" },
  { id: "us-ca-cppa", name: "California Privacy Protection Agency", jurisdiction: "California", covers: "privacy, CCPA rulemaking and enforcement", url: "https://cppa.ca.gov/announcements/" },
  // United Kingdom
  { id: "uk-legislation", name: "legislation.gov.uk: new legislation", jurisdiction: "United Kingdom", covers: "acts and statutory instruments, all sectors", url: "https://www.legislation.gov.uk/new/data.feed" },
  { id: "uk-fca", name: "FCA news", jurisdiction: "United Kingdom", covers: "financial services, markets, crypto assets, consumer duty", url: "https://www.fca.org.uk/news/rss.xml" },
  { id: "uk-boe", name: "Bank of England news", jurisdiction: "United Kingdom", covers: "banking, insurance, prudential regulation", url: "https://www.bankofengland.co.uk/rss/news" },
  { id: "uk-ico", name: "ICO news", jurisdiction: "United Kingdom", covers: "data protection, privacy, AI, cookies", url: "https://ico.org.uk/about-the-ico/media-centre/news-and-blogs/" },
  { id: "uk-cma", name: "Competition and Markets Authority", jurisdiction: "United Kingdom", covers: "competition, mergers, consumer protection, digital markets", url: "https://www.gov.uk/government/organisations/competition-and-markets-authority.atom" },
  // European Union
  { id: "eu-edpb", name: "European Data Protection Board news", jurisdiction: "European Union", covers: "GDPR, privacy, AI", url: "https://www.edpb.europa.eu/news/news_en" },
  { id: "eu-esma", name: "ESMA news", jurisdiction: "European Union", covers: "securities, funds, MiCA, market conduct", url: "https://www.esma.europa.eu/press-news/esma-news" },
  { id: "eu-eba", name: "European Banking Authority press releases", jurisdiction: "European Union", covers: "banking, payments, DORA, anti-money laundering", url: "https://www.eba.europa.eu/publications-and-media/press-releases" },
  { id: "eu-ecb", name: "European Central Bank press", jurisdiction: "European Union", covers: "banking supervision, euro area monetary policy", url: "https://www.ecb.europa.eu/rss/press.html" },
  { id: "eu-ema", name: "European Medicines Agency news", jurisdiction: "European Union", covers: "medicines", url: "https://www.ema.europa.eu/en/news" },
  { id: "fr-cnil", name: "CNIL news", jurisdiction: "France", covers: "data protection, cookies, AI", url: "https://www.cnil.fr/en/news" },
  { id: "ie-dpc", name: "Data Protection Commission news", jurisdiction: "Ireland", covers: "data protection, GDPR enforcement", url: "https://www.dataprotection.ie/en/news-media" },
  // Asia-Pacific and Canada
  { id: "au-oaic", name: "OAIC media centre", jurisdiction: "Australia", covers: "privacy, freedom of information", url: "https://www.oaic.gov.au/news/media-centre" },
  { id: "au-accc", name: "ACCC news centre", jurisdiction: "Australia", covers: "competition, consumer protection", url: "https://www.accc.gov.au/news-centre" },
  { id: "sg-mas", name: "Monetary Authority of Singapore news", jurisdiction: "Singapore", covers: "financial services, payments, crypto assets", url: "https://www.mas.gov.sg/news" },
  { id: "sg-pdpc", name: "PDPC news and events", jurisdiction: "Singapore", covers: "data protection, AI governance", url: "https://www.pdpc.gov.sg/news-and-events" },
  { id: "hk-hkma", name: "HKMA press releases", jurisdiction: "Hong Kong", covers: "banking, payments, stablecoins", url: "https://www.hkma.gov.hk/eng/news-and-media/press-releases/" },
  { id: "ca-opc", name: "Privacy Commissioner of Canada announcements", jurisdiction: "Canada", covers: "privacy, PIPEDA", url: "https://www.priv.gc.ca/en/opc-news/news-and-announcements/" },
  { id: "ca-gazette", name: "Canada Gazette", jurisdiction: "Canada", covers: "federal regulations, all sectors", url: "https://gazette.gc.ca/rp-pr/publications-eng.html" },
  // International
  { id: "intl-bis", name: "Bank for International Settlements press releases", jurisdiction: "International", covers: "banking standards, Basel Committee", url: "https://www.bis.org/doclist/all_pressrels.rss" },
];

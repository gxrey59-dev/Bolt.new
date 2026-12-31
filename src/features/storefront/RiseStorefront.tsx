import { ArrowUpRight, ArrowRight, ExternalLink, Instagram, Sparkles } from "lucide-react";
import "./rise-storefront.css";

const shopUrl = "https://rise-streetwear-shop.fourthwall.com/";

const principles = [
  { number: "01", title: "LETTERING FIRST", copy: "Graffiti-rooted design. The letters lead; everything else earns its place." },
  { number: "02", title: "BUILT TO WEAR", copy: "Streetwear and original graphic work made to carry the RISE identity off the wall." },
  { number: "03", title: "NO FAKE DROPS", copy: "Only items actually listed in the shop are available to buy. Availability and checkout are handled there." },
];

export default function RiseStorefront() {
  return (
    <main className="rise-store">
      <div className="rise-grain" aria-hidden="true" />
      <header className="rise-store-nav">
        <a className="rise-wordmark" href="#shop" aria-label="RISE home">RISE<span>®</span></a>
        <nav aria-label="Main navigation">
          <a href="#manifesto">THE CODE</a>
          <a href={shopUrl} target="_blank" rel="noreferrer">SHOP</a>
        </nav>
        <a className="rise-nav-cta" href={shopUrl} target="_blank" rel="noreferrer">
          ENTER THE SHOP <ArrowUpRight size={15} />
        </a>
      </header>

      <section className="rise-hero" aria-labelledby="rise-title">
        <div className="rise-hero-copy">
          <p className="rise-eyebrow"><span className="rise-live-dot" /> INDEPENDENT ART / STREETWEAR</p>
          <h1 id="rise-title">MAKE<br /><span>YOUR</span><br />MARK<span className="rise-period">.</span></h1>
          <p className="rise-intro">Born from lettering. Built from persistence. RISE is an independent creative project bringing graffiti-rooted artwork into streetwear and original drops.</p>
          <div className="rise-hero-actions">
            <a className="rise-button rise-button-primary" href={shopUrl} target="_blank" rel="noreferrer">SHOP THE CURRENT DROP <ArrowUpRight size={17} /></a>
            <a className="rise-text-link" href="#manifesto">WHY RISE <ArrowRight size={15} /></a>
          </div>
          <p className="rise-microcopy">REAL PRODUCTS. REAL CHECKOUT. NO MADE-UP INVENTORY.</p>
        </div>
        <div className="rise-art-panel" aria-label="RISE original typographic artwork">
          <div className="rise-art-top"><span>RISE / ORIGINAL MARK</span><span>001—∞</span></div>
          <div className="rise-art-grid" aria-hidden="true" />
          <div className="rise-art-word">RISE</div>
          <div className="rise-art-scratch">UP FROM THE STATIC</div>
          <div className="rise-art-bottom"><span>LETTERING FIRST</span><span>VENTURA COUNTY, CA</span></div>
        </div>
        <div className="rise-hero-index"><span>SCROLL TO EXPLORE</span><span>01 / 03</span></div>
      </section>

      <section className="rise-code" id="manifesto">
        <div className="rise-section-heading">
          <p className="rise-eyebrow">THE FOUNDATION / 001</p>
          <h2>NOT MADE<br />TO BLEND IN<span>.</span></h2>
        </div>
        <div className="rise-principles">
          {principles.map((item) => (
            <article className="rise-principle" key={item.number}>
              <span>{item.number}</span>
              <h3>{item.title}</h3>
              <p>{item.copy}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="rise-shop-callout">
        <div>
          <p className="rise-eyebrow"><Sparkles size={13} /> THE NEXT MOVE</p>
          <h2>FIND YOUR<br /><span>RISE.</span></h2>
          <p>Browse the live storefront for current products, sizes, pricing, shipping details and secure checkout.</p>
        </div>
        <a className="rise-button rise-button-primary rise-button-large" href={shopUrl} target="_blank" rel="noreferrer">
          OPEN THE RISE SHOP <ExternalLink size={17} />
        </a>
      </section>

      <footer className="rise-store-footer">
        <a className="rise-wordmark" href="#shop">RISE<span>®</span></a>
        <p>INDEPENDENT BY DESIGN. LETTERING FIRST.</p>
        <a href={shopUrl} target="_blank" rel="noreferrer">FOURTHWALL STOREFRONT <ArrowUpRight size={13} /></a>
      </footer>
    </main>
  );
}

# Lighthouse

Production build (`next build && next start`) on localhost, signed in, Lighthouse 13.8.0. Mobile uses Lighthouse's default throttling (slow 4G, 4x CPU slowdown); desktop uses its desktop preset. Full reports are the HTML files beside this one.

| Page | Device | Performance | Accessibility | Best practices | SEO | LCP | TBT | CLS |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| `/login` | desktop | 100 | 100 | 100 | 100 | 0.2 s | 30 ms | 0 |
| `/login` | mobile | 100 | 100 | 100 | 100 | 0.8 s | 40 ms | 0 |
| `/dashboard` | desktop | 100 | 100 | 100 | 100 | 0.2 s | 0 ms | 0.009 |
| `/dashboard` | mobile | 100 | 100 | 100 | 100 | 0.7 s | 30 ms | 0.003 |
| `/shipments` | desktop | 100 | 100 | 100 | 100 | 0.2 s | 0 ms | 0 |
| `/shipments` | mobile | 100 | 100 | 100 | 100 | 0.7 s | 20 ms | 0.001 |
| `/billing` | desktop | 100 | 100 | 100 | 100 | 0.2 s | 0 ms | 0 |
| `/billing` | mobile | 100 | 100 | 100 | 100 | 0.7 s | 40 ms | 0.001 |
| `/admin` | desktop | 100 | 100 | 100 | 100 | 0.2 s | 0 ms | 0.01 |
| `/admin` | mobile | 100 | 100 | 100 | 100 | 0.7 s | 40 ms | 0.059 |

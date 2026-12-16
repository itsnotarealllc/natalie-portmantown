# Natalie Portmantown

A world map where every place is renamed with a celebrity portmanteau (Brad Pittsburgh, Cincinatalie Portman…).
Anyone can add one; when a place has several, people vote for the best.

- `index.html`: the whole site (Leaflet map, search, add form, voting)
- `store.js`: everything that talks to the database (Supabase)
- `config.js`: the Supabase address and publishable key (public by design)
- `supabase/schema.sql`: tables and security rules. Anyone reads; visitors add (10 an hour, no links or slurs,
  celebrity must have a Wikipedia article) and vote; only admins edit, delete, approve and clear reports
- `img/`: celebrity photos for the original names; new names use their Wikipedia photo
- `places.json`: place finder data from GeoNames (CC BY 4.0); `countries.json`, `states.json`: map outlines

New names show only when zoomed in close until an admin approves them. Admins sign in at `/#admin`.

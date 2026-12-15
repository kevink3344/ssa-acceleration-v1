# Login panel photo sources

Every photograph in this folder is **CC0 (public domain)**, taken from
Wikimedia Commons. CC0 places the work in the public domain, so no attribution
is required on the login screen — this file records provenance so the origin of
each image can be traced later.

Images are resized to 900px wide and recompressed to stay under 200 KB each
(`node scripts/optimize-login-panel-photos.mjs`), so the sign-in screen never
pulls a heavy file. Most were fetched with
`node scripts/fetch-login-panel-photos.mjs`; `forest-path.jpg` was fetched
individually because its Commons thumbnail exceeded the budget at every
search-result size.

| Preset | File | Licence | Author | Source |
|---|---|---|---|---|
| mountain-lake | `mountain-lake.jpg` | CC0 | Jesse Gardner (plasticmind) | [Commons](https://commons.wikimedia.org/wiki/File:Salt_Lake_City_mountains_(Unsplash).jpg) |
| waterfall | `waterfall.jpg` | CC0 | Ted Moravec | [Commons](https://commons.wikimedia.org/wiki/File:A_waterfall_-_Flickr_-_Ted_Moravec.jpg) |
| forest-path | `forest-path.jpg` | CC0 | Zed Can77 | [Commons](https://commons.wikimedia.org/wiki/File:Forest_path_surrounded_by_green_trees.jpg) |
| city-view | `city-view.jpg` | CC0 | Shenzybaby | [Commons](https://commons.wikimedia.org/wiki/File:Vang_Vieng_skyline_at_dusk_2026_06_07.jpg) |
| business-district | `business-district.jpg` | CC0 | Cmasi | [Commons](https://commons.wikimedia.org/wiki/File:Business_District_162628.jpg) |
| river-valley | `river-valley.jpg` | CC0 | DimiTalen | [Commons](https://commons.wikimedia.org/wiki/File:View_of_the_Muhr_Valley_towards_Pichlern_from_the_B99_at_Staig,_St._Margarethen_im_Lungau,_2023.jpg) |
| desert-road | `desert-road.jpg` | CC0 | Jonathan Adeline (bodhiz) | [Commons](https://commons.wikimedia.org/wiki/File:Crossing_The_Road_(Unsplash).jpg) |

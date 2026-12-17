# MapAtlas Camera Index

[MapAtlas / MapMetrics driver reports](https://mapatlas.eu/camera-index), snapshot 2024-05-21, published 2026-08-27. Licensed under [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/).

This app converts the GeoJSON downloads for the 40 countries in MapAtlas’s European country table and for the United States into its own offline format. The pack contains 42,745 European and 8,067 US points. Seventeen points reported inactive were excluded.

The app rounds coordinates to four decimal places and maps the four camera classes to its own warning labels. It treats each MapAtlas record as a point and leaves direction unspecified. Numerical limits are shown for eligible fixed speed cameras with a constant limit. US and UK points omit numerical limits because their units are uncertain. Average-speed locations show a point warning because the source supplies no section endpoints.

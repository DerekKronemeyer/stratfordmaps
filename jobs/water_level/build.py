# Watershed map, Flooding tab, water height slider (static/waterlevel.js): NRCan's HRDEM 2020 1 m ground model
# (CGVD2013) resampled to a ~2 m Web Mercator grid inside the Town boundary. Each pixel's red channel is its ground
# height in tenths of a metre (0 = at or below sea level, 60 = 6 m); higher ground, water and land outside the Town
# are 255. The slider shades every pixel at or below the chosen height, like the Province's Extreme Flood Scenario line
# (low ground behind roads counts even when it is not connected to the sea).
# Run once: python build.py  ->  src/static/data/water_level.png + water_level.json (committed)
import json
from pathlib import Path
import numpy as np, rasterio
from PIL import Image
from rasterio.features import rasterize
from rasterio.warp import reproject, Resampling
from rasterio.transform import from_origin
from shapely.geometry import shape, mapping
from shapely.ops import transform
from pyproj import Transformer

HERE = Path(__file__).resolve().parent
OUT = HERE.parent.parent / 'src' / 'static' / 'data'
DTM = 'C:/Users/Derek/gisdata/stratford-flow/dtm_native_3979.tif'  # made by ideas/stratfordmaps-site/flow/01_download.py
TOP_DM = 60   # heights above this aren't kept
CELL = 2.9    # Web Mercator metres, about 2 m on the ground at Stratford

town4326 = shape(json.loads((HERE.parent / 'housing_streets' / 'town_boundary.geojson').read_text()))
town = transform(Transformer.from_crs(4326, 3857, always_xy=True).transform, town4326)
x0, y0, x1, y1 = town.bounds
W, H = int(np.ceil((x1 - x0) / CELL)), int(np.ceil((y1 - y0) / CELL))
T = from_origin(x0, y1, CELL, CELL)
z = np.full((H, W), np.nan, dtype='float32')
with rasterio.open(DTM) as src:
    reproject(rasterio.band(src, 1), z, dst_transform=T, dst_crs='EPSG:3857', dst_nodata=np.nan, resampling=Resampling.average)
inside = rasterize([(mapping(town), 1)], out_shape=z.shape, transform=T).astype(bool)
dm = np.round(np.clip(z, 0, None) * 10)
keep = inside & ~np.isnan(z) & (dm <= TOP_DM)
img = np.where(keep, dm, 255).astype('uint8')
# Crop to the kept pixels.
r, c = np.nonzero(keep)
r0, r1, c0, c1 = r.min(), r.max() + 1, c.min(), c.max() + 1
img = img[r0:r1, c0:c1]
Image.fromarray(img, 'L').save(OUT / 'water_level.png', optimize=True)
to4326 = Transformer.from_crs(3857, 4326, always_xy=True).transform
L, R, Tp, B = x0 + c0 * CELL, x0 + c1 * CELL, y1 - r0 * CELL, y1 - r1 * CELL
corners = [to4326(L, Tp), to4326(R, Tp), to4326(R, B), to4326(L, B)]
meta = {'size': [int(c1 - c0), int(r1 - r0)], 'coordinates': [[round(a, 6), round(b, 6)] for a, b in corners], 'cellM': round(CELL * np.cos(np.radians(town4326.centroid.y)), 2)}
(OUT / 'water_level.json').write_text(json.dumps(meta) + '\n', encoding='utf-8')
cell_m2 = meta['cellM'] ** 2
for lv in (1, 2, 3.1, 4.28, 5):
    print(lv, 'm:', round(((img <= lv * 10)).sum() * cell_m2 / 4046.86), 'acres')
print(meta, (OUT / 'water_level.png').stat().st_size // 1024, 'KB')

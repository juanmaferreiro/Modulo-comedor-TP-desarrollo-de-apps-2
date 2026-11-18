-- Los platos pasan de las ilustraciones (/images/x.svg) a fotos reales (/images/x.jpg).
-- Las 16 ilustraciones tienen su foto con el mismo nombre; links externos y archivos subidos no se tocan.
UPDATE "MenuItem"
SET "imageUrl" = substr("imageUrl", 1, length("imageUrl") - 4) || '.jpg'
WHERE "imageUrl" IN (
  '/images/agua-saborizada.svg', '/images/agua.svg', '/images/bowl.svg', '/images/brownie.svg',
  '/images/cafe-frio.svg', '/images/cafe.svg', '/images/cheesecake.svg', '/images/ensalada.svg',
  '/images/hamburguesa.svg', '/images/jugo.svg', '/images/limonada.svg', '/images/milanesa.svg',
  '/images/pasta.svg', '/images/tarta.svg', '/images/wok.svg', '/images/wrap.svg'
);

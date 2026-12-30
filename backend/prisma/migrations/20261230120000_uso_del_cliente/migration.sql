-- En qué ciudad usa la app cada cliente y cuándo fue la última vez.
ALTER TABLE "users" ADD COLUMN "citySlug" TEXT;
ALTER TABLE "users" ADD COLUMN "lastSeenAt" TIMESTAMP(3);

-- Quién canceló el mandado (los viajes y los pedidos ya lo guardaban).
ALTER TABLE "errands" ADD COLUMN "cancelledBy" TEXT;

-- Relleno: quien ya pidió algo tiene ciudad, la de su último servicio. Mismo
-- criterio que el código (centroide activo más cercano, a 40 km o menos).
WITH puntos AS (
  SELECT "passengerId" AS uid, "originLat" AS lat, "originLng" AS lng, "createdAt" AS en FROM "trips"
  UNION ALL
  SELECT "userId", "dropoffLat", "dropoffLng", "createdAt" FROM "errands"
  UNION ALL
  SELECT "userId", "deliveryLat", "deliveryLng", "createdAt" FROM "orders"
), ultimo AS (
  SELECT DISTINCT ON (uid) uid, lat, lng
  FROM puntos
  WHERE uid IS NOT NULL AND lat IS NOT NULL AND lng IS NOT NULL
  ORDER BY uid, en DESC
)
UPDATE "users" u
SET "citySlug" = (
  SELECT m."slug" FROM "municipalities" m
  WHERE m."isActive" AND 2 * 6371 * asin(sqrt(
      power(sin(radians(m."lat" - p.lat) / 2), 2)
      + cos(radians(p.lat)) * cos(radians(m."lat"))
        * power(sin(radians(m."lng" - p.lng) / 2), 2)
    )) <= 40
  ORDER BY 2 * 6371 * asin(sqrt(
      power(sin(radians(m."lat" - p.lat) / 2), 2)
      + cos(radians(p.lat)) * cos(radians(m."lat"))
        * power(sin(radians(m."lng" - p.lng) / 2), 2)
    )) ASC
  LIMIT 1
)
FROM ultimo p
WHERE p.uid = u."id";

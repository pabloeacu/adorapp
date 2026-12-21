-- Motor de eventos reutilizable — Fase 1: config por evento + almacenamiento de assets.
-- 100% ADITIVO. event_events.config jsonb guarda TODO el branding/contenido editable de cada
-- evento (colores, imágenes, música, copy, countdown, datos del lugar, textos del formulario).
-- Inerte hasta que el cliente lo consuma. No toca ninguna columna existente ni datos del ministerio.
--
-- Bucket de Storage 'event-assets' (PÚBLICO: la landing sirve imágenes/música a visitantes
-- anónimos; la escritura es SOLO de un pastor activo). Mismo patrón que el bucket 'avatars'
-- (landmine #72): lectura pública + escritura gateada por is_pastor().

ALTER TABLE public.event_events
  ADD COLUMN IF NOT EXISTS config jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Bucket público para los assets de los eventos (imágenes de fondo/hero/alusivas + música).
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'event-assets', 'event-assets', true, 26214400,  -- 25 MB (cubre música mp3 + imágenes)
  ARRAY['image/png','image/jpeg','image/webp','image/gif','image/svg+xml',
        'audio/mpeg','audio/mp3','audio/ogg','audio/wav']
)
ON CONFLICT (id) DO NOTHING;

-- RLS de storage.objects para el bucket: lectura pública, escritura solo pastor activo.
-- auth call envuelto en (select ...) por performance (landmine #90).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
                 AND policyname='event_assets_public_read') THEN
    CREATE POLICY event_assets_public_read ON storage.objects
      FOR SELECT TO public USING (bucket_id = 'event-assets');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
                 AND policyname='event_assets_pastor_insert') THEN
    CREATE POLICY event_assets_pastor_insert ON storage.objects
      FOR INSERT TO authenticated
      WITH CHECK (bucket_id = 'event-assets' AND (SELECT public.is_pastor()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
                 AND policyname='event_assets_pastor_update') THEN
    CREATE POLICY event_assets_pastor_update ON storage.objects
      FOR UPDATE TO authenticated
      USING (bucket_id = 'event-assets' AND (SELECT public.is_pastor()))
      WITH CHECK (bucket_id = 'event-assets' AND (SELECT public.is_pastor()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
                 AND policyname='event_assets_pastor_delete') THEN
    CREATE POLICY event_assets_pastor_delete ON storage.objects
      FOR DELETE TO authenticated
      USING (bucket_id = 'event-assets' AND (SELECT public.is_pastor()));
  END IF;
END $$;

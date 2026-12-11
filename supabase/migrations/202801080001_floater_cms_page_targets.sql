-- Extend public floater targeting to optionally target individual CMS pages
-- in addition to (or instead of) whole public sites.
-- NULL remains intentional: existing floaters retain their legacy "all public sites" behavior.

ALTER TABLE floater
  DROP CONSTRAINT IF EXISTS floater_site_targets_shape_check;

ALTER TABLE floater
  ADD CONSTRAINT floater_site_targets_shape_check
  CHECK (
    site_targets IS NULL
    OR (
      jsonb_typeof(site_targets) = 'object'
      AND site_targets ? 'main_site'
      AND jsonb_typeof(site_targets -> 'main_site') = 'boolean'
      AND site_targets ? 'microsite_ids'
      AND jsonb_typeof(site_targets -> 'microsite_ids') = 'array'
      AND (
        NOT (site_targets ? 'cms_page_ids')
        OR jsonb_typeof(site_targets -> 'cms_page_ids') = 'array'
      )
      AND (
        (site_targets ->> 'main_site')::boolean
        OR jsonb_array_length(site_targets -> 'microsite_ids') > 0
        OR (
          site_targets ? 'cms_page_ids'
          AND jsonb_array_length(site_targets -> 'cms_page_ids') > 0
        )
      )
    )
  );

COMMENT ON COLUMN floater.site_targets IS
  'Nullable public-site and CMS page targeting: {main_site:boolean, microsite_ids:uuid[], cms_page_ids?:uuid[]}; NULL preserves legacy all-sites visibility.';

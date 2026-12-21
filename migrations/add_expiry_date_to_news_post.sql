-- Add optional expiry date to news_post.
-- After this timestamp the article is treated as archived and hidden from front-end displays.
ALTER TABLE news_post ADD COLUMN IF NOT EXISTS expiry_date timestamptz;

-- 0028: Optional header color on classes (hex color string such as #3b82f6).
-- The API probes for this column (services/schemaSupport.js) so databases without
-- this migration keep working seamlessly.

alter table classes add column if not exists header_color text;

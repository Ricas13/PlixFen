ALTER TABLE retail_promotions ADD COLUMN returning_after_days integer CHECK(returning_after_days BETWEEN 1 AND 3650);
ALTER TABLE retail_promotions ADD CHECK(returning_after_days IS NULL OR scope='new');

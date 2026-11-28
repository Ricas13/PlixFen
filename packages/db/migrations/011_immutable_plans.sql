CREATE FUNCTION protect_published_plan_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.published_at IS NOT NULL THEN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'published_plan_immutable'; END IF;
  IF NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'published_plan_immutable'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER protect_published_version BEFORE UPDATE OR DELETE ON plan_versions FOR EACH ROW EXECUTE FUNCTION protect_published_plan_version();
CREATE FUNCTION protect_published_plan_resources() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE frozen timestamptz;
BEGIN
 IF TG_OP<>'INSERT' THEN
  SELECT published_at INTO frozen FROM plan_versions WHERE organisation_id=OLD.organisation_id AND seller_id=OLD.seller_id AND id=OLD.version_id FOR UPDATE;
  IF frozen IS NOT NULL THEN RAISE EXCEPTION 'published_plan_immutable'; END IF;
 END IF;
 IF TG_OP<>'DELETE' THEN
  SELECT published_at INTO frozen FROM plan_versions WHERE organisation_id=NEW.organisation_id AND seller_id=NEW.seller_id AND id=NEW.version_id FOR UPDATE;
  IF frozen IS NOT NULL THEN RAISE EXCEPTION 'published_plan_immutable'; END IF;
  RETURN NEW;
 END IF;
 RETURN OLD;
END;
$$;
CREATE TRIGGER protect_plan_servers BEFORE INSERT OR UPDATE OR DELETE ON plan_servers FOR EACH ROW EXECUTE FUNCTION protect_published_plan_resources();
CREATE TRIGGER protect_plan_libraries BEFORE INSERT OR UPDATE OR DELETE ON plan_libraries FOR EACH ROW EXECUTE FUNCTION protect_published_plan_resources();

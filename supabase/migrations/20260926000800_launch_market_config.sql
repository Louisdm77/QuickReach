-- Launch market configuration: Nigeria > Oyo State > Ibadan.
--
-- This is configuration data, not demo data. Ibadan is the first market and
-- nothing in the application code refers to it by name (constitution section 62).
--
-- Deliberately NOT seeded here, because they must come from real-world work:
--   * the Ibadan service-area boundary and delivery zones (drawn with operations
--     and validated on the ground), and
--   * pricing rule sets and commission rates (commercial decisions).
-- Until a service area is active, no address can pass service-area validation.

insert into geo.countries (code, name, currency_code, phone_country_code, default_locale, is_active)
values ('NG', 'Nigeria', 'NGN', '+234', 'en-NG', true)
on conflict (code) do nothing;

insert into geo.regions (country_code, code, name)
values ('NG', 'OY', 'Oyo State')
on conflict (country_code, code) do nothing;

insert into geo.cities (region_id, slug, name, time_zone, status, center)
select r.id, 'ibadan', 'Ibadan', 'Africa/Lagos', 'planned',
       extensions.st_setsrid(extensions.st_makepoint(3.9470, 7.3775), 4326)
from geo.regions r
where r.country_code = 'NG' and r.code = 'OY'
on conflict (slug) do nothing;

insert into org.vendor_types
  (code, name, prep_time_based, perishable, requires_license_verification, supports_prescriptions, supports_age_restricted)
values
  ('restaurant', 'Restaurant', true, true, false, false, false),
  ('bakery', 'Bakery', true, true, false, false, false),
  ('grocery', 'Grocery store', false, true, false, false, true),
  ('supermarket', 'Supermarket', false, true, false, false, true),
  ('convenience_store', 'Convenience store', false, false, false, false, true),
  -- Regulated behaviour stays OFF until Nigerian requirements are verified (constitution section 29).
  ('pharmacy', 'Pharmacy', false, false, true, false, false),
  ('fashion', 'Fashion and boutique', false, false, false, false, false),
  ('electronics', 'Electronics', false, false, false, false, false),
  ('cosmetics', 'Cosmetics and beauty', false, false, false, false, false),
  ('retail', 'Local retailer', false, false, false, false, false),
  ('social_seller', 'Instagram or WhatsApp seller', false, false, false, false, false),
  ('ecommerce', 'E-commerce business', false, false, false, false, false),
  ('corporate', 'Corporate business', false, false, false, false, false),
  ('other', 'Other business', false, false, false, false, false)
on conflict (code) do nothing;

-- Launch decisions recorded as switchable flags rather than code.
insert into platform.feature_flags (key, description, enabled) values
  ('payments.pay_on_delivery', 'Cash or transfer to the rider at the door. Off until a cash reconciliation policy exists.', false),
  ('fleet.vehicle.motorcycle', 'Motorcycle riders can go online.', true),
  ('fleet.vehicle.tricycle', 'Tricycle (keke) riders can go online.', false),
  ('fleet.vehicle.car', 'Car drivers can go online.', false),
  ('fleet.vehicle.van', 'Van drivers can go online.', false),
  ('fleet.engagement.fleet_partner', 'Partner fleet companies can onboard riders.', false),
  ('vertical.pharmacy.prescriptions', 'Prescription handling for pharmacies. Requires verified regulatory review first.', false),
  ('marketplace.customer_pickup', 'Customers can choose to collect orders themselves.', true)
on conflict (key) do nothing;

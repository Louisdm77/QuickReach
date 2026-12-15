-- Stores can advertise printed gift notes; gift messages are separate from shop instructions.
alter table org.vendors add column if not exists supports_gift_notes boolean not null default false;
alter table commerce.orders add column if not exists gift_note text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'orders_gift_note_requires_gift' and conrelid = 'commerce.orders'::regclass) then
    alter table commerce.orders add constraint orders_gift_note_requires_gift check (gift_note is null or (is_gift and char_length(gift_note) <= 240));
  end if;
end $$;

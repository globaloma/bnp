-- ---------------------------------------------------------------------------
-- Admin: delete a product (inventory line).
--
-- RLS lets only the owning merchant delete a product ("products all own"); the
-- warehouse and admins have read-only access. So a discontinued line a
-- merchant never removes — e.g. an Ankara tote zeroed through the stock-change
-- approval route — lingers in the FC inventory list with 0 units and no way to
-- clear it.
--
-- This SECURITY DEFINER function lets an admin remove such a line. It is
-- guarded: the product must hold no units at all (nothing on-hand, staged,
-- quarantined, or reserved for open orders), so deleting can never orphan
-- tracked stock. Zero it first (the approval route does this), then delete.
--
-- Past orders keep their product_name text and have product_id set to null
-- (orders.product_id is ON DELETE SET NULL), so order history and invoices are
-- unaffected. Marketplace rows, pick tasks, inbound lines, alerts, etc. cascade.
-- ---------------------------------------------------------------------------

begin;

create or replace function admin_delete_product(p_product uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  prod products;
begin
  if not is_admin() then
    raise exception 'Only an admin can delete inventory.';
  end if;

  select * into prod from products where id = p_product;
  if prod.id is null then
    raise exception 'Product not found.';
  end if;

  if coalesce(prod.on_hand, 0) <> 0
     or coalesce(prod.staged, 0) <> 0
     or coalesce(prod.quarantined, 0) <> 0
     or coalesce(prod.allocated, 0) <> 0 then
    raise exception
      'This product still has units in the warehouse (% on-hand, % staged, % quarantined, % reserved). Clear its stock to zero before deleting.',
      prod.on_hand, prod.staged, prod.quarantined, prod.allocated
      using errcode = 'P0001';
  end if;

  delete from products where id = p_product;
end $$;

revoke all on function admin_delete_product(uuid) from public, anon;
grant execute on function admin_delete_product(uuid) to authenticated;

commit;

-- =============================================================================
-- مكّن — خصم مخزون نقاط البيع وإصدار الفاتورة في معاملة واحدة
-- يُراجع ثم يُشغَّل يدوياً في محرر SQL. لا يُشغَّل من التطبيق.
-- يتطلب الجداول: mken_saas_clients, mken_inventory_items,
-- mken_inventory_transactions, mken_invoices.
--
-- deduct_inventory_stock: SECURITY DEFINER، search_path ثابت،
-- EXECUTE لـ service_role فقط (يُسحب من PUBLIC و anon و authenticated).
-- issue_tenant_sale: يقفل صفوف المخزون، يرفض أو يحذّر عند النقص،
-- يخصم، يكتب حركة مخزون، ويُدرج الفاتورة برقم تسلسلي لكل مستأجر.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.mken_invoice_counters (
  tenant_slug text PRIMARY KEY,
  last_number bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.mken_invoice_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.mken_invoice_counters FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.mken_invoice_counters TO service_role;

CREATE OR REPLACE FUNCTION public.deduct_inventory_stock(
  p_tenant text,
  p_item_id text,
  p_quantity integer,
  p_reference_id text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_current_qty integer;
BEGIN
  IF p_tenant IS NULL OR btrim(p_tenant) = '' OR p_item_id IS NULL OR btrim(p_item_id) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'missing_args');
  END IF;
  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'invalid_quantity');
  END IF;

  SELECT quantity INTO v_current_qty
  FROM public.mken_inventory_items
  WHERE tenant_slug = p_tenant AND id = p_item_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'product_not_found');
  END IF;

  IF COALESCE(v_current_qty, 0) < p_quantity THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'insufficient_stock',
      'available', COALESCE(v_current_qty, 0),
      'requested', p_quantity
    );
  END IF;

  UPDATE public.mken_inventory_items
  SET quantity = quantity - p_quantity,
      updated_at = now()
  WHERE tenant_slug = p_tenant AND id = p_item_id;

  INSERT INTO public.mken_inventory_transactions (tenant_slug, item_id, type, quantity, reference_id, notes)
  VALUES (p_tenant, p_item_id, 'stock-out', p_quantity, NULLIF(btrim(COALESCE(p_reference_id, '')), ''), 'خصم مخزون — مبيعات');

  RETURN jsonb_build_object('success', true, 'remaining', COALESCE(v_current_qty, 0) - p_quantity);
END;
$$;

REVOKE ALL ON FUNCTION public.deduct_inventory_stock(text, text, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deduct_inventory_stock(text, text, integer, text) TO service_role;

CREATE OR REPLACE FUNCTION public.issue_tenant_sale(
  p_tenant text,
  p_customer_name text,
  p_customer_phone text,
  p_customer_id text,
  p_items jsonb,
  p_subtotal numeric,
  p_tax numeric,
  p_discount numeric,
  p_total numeric,
  p_payment_method text,
  p_stock_lines jsonb,
  p_stock_policy text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_line record;
  v_qty integer;
  v_available integer;
  v_seq bigint;
  v_id text;
  v_warnings jsonb := '[]'::jsonb;
  v_policy text := CASE WHEN lower(COALESCE(p_stock_policy, 'reject')) = 'warn' THEN 'warn' ELSE 'reject' END;
BEGIN
  IF p_tenant IS NULL OR btrim(p_tenant) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'missing_tenant');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mken_saas_clients WHERE tenant_slug = p_tenant) THEN
    RETURN jsonb_build_object('success', false, 'error', 'tenant_not_found');
  END IF;

  FOR v_line IN
    SELECT item_id, qty
    FROM jsonb_to_recordset(COALESCE(p_stock_lines, '[]'::jsonb)) AS x(item_id text, qty integer)
    ORDER BY item_id
  LOOP
    v_qty := COALESCE(v_line.qty, 0);
    IF v_qty <= 0 OR v_line.item_id IS NULL OR btrim(v_line.item_id) = '' THEN
      RETURN jsonb_build_object('success', false, 'error', 'invalid_stock_line');
    END IF;

    SELECT quantity INTO v_available
    FROM public.mken_inventory_items
    WHERE tenant_slug = p_tenant AND id = v_line.item_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('success', false, 'error', 'product_not_found', 'item_id', v_line.item_id);
    END IF;

    IF COALESCE(v_available, 0) < v_qty THEN
      v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
        'itemId', v_line.item_id,
        'requested', v_qty,
        'available', COALESCE(v_available, 0)
      ));
      IF v_policy = 'reject' THEN
        RETURN jsonb_build_object('success', false, 'error', 'insufficient_stock', 'warnings', v_warnings);
      END IF;
    END IF;
  END LOOP;

  FOR v_line IN
    SELECT item_id, qty
    FROM jsonb_to_recordset(COALESCE(p_stock_lines, '[]'::jsonb)) AS x(item_id text, qty integer)
    ORDER BY item_id
  LOOP
    SELECT quantity INTO v_available
    FROM public.mken_inventory_items
    WHERE tenant_slug = p_tenant AND id = v_line.item_id
    FOR UPDATE;

    IF COALESCE(v_available, 0) < COALESCE(v_line.qty, 0) THEN
      CONTINUE;
    END IF;

    UPDATE public.mken_inventory_items
    SET quantity = quantity - v_line.qty,
        updated_at = now()
    WHERE tenant_slug = p_tenant AND id = v_line.item_id;
  END LOOP;

  INSERT INTO public.mken_invoice_counters (tenant_slug, last_number)
  VALUES (p_tenant, 1)
  ON CONFLICT (tenant_slug) DO UPDATE
  SET last_number = public.mken_invoice_counters.last_number + 1,
      updated_at = now()
  RETURNING last_number INTO v_seq;

  v_id := p_tenant || '-INV-' || lpad(v_seq::text, 6, '0');

  INSERT INTO public.mken_invoices (
    id, tenant_slug, customer_id, customer_name, customer_phone, items,
    subtotal, tax_amount, discount, total_amount, payment_status, payment_method, type,
    created_at, updated_at
  ) VALUES (
    v_id,
    p_tenant,
    NULLIF(btrim(COALESCE(p_customer_id, '')), ''),
    COALESCE(NULLIF(btrim(COALESCE(p_customer_name, '')), ''), 'عميل نقدي'),
    NULLIF(btrim(COALESCE(p_customer_phone, '')), ''),
    COALESCE(p_items, '[]'::jsonb),
    COALESCE(p_subtotal, 0),
    COALESCE(p_tax, 0),
    COALESCE(p_discount, 0),
    COALESCE(p_total, 0),
    'paid',
    NULLIF(btrim(COALESCE(p_payment_method, '')), ''),
    'invoice',
    now(),
    now()
  );

  INSERT INTO public.mken_inventory_transactions (tenant_slug, item_id, type, quantity, reference_id, notes)
  SELECT p_tenant, x.item_id, 'stock-out', x.qty, v_id, 'فاتورة مبيعات'
  FROM jsonb_to_recordset(COALESCE(p_stock_lines, '[]'::jsonb)) AS x(item_id text, qty integer)
  WHERE x.qty > 0
    AND NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(v_warnings) w
      WHERE w->>'itemId' = x.item_id
    );

  RETURN jsonb_build_object(
    'success', true,
    'invoice_id', v_id,
    'invoice_number', v_seq,
    'warnings', v_warnings
  );
END;
$$;

REVOKE ALL ON FUNCTION public.issue_tenant_sale(text, text, text, text, jsonb, numeric, numeric, numeric, numeric, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_tenant_sale(text, text, text, text, jsonb, numeric, numeric, numeric, numeric, text, jsonb, text) TO service_role;

COMMIT;

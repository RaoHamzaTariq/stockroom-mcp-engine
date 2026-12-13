import type { McpServer } from "@modelcontextprotocol/server";
import {
  registerAppResource,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import {
  KPI_DASHBOARD_HTML,
  PO_CARD_HTML,
  REORDER_FORM_HTML,
  STOCK_TABLE_HTML,
} from "./widget-bundles";

/** Resource URIs the inventory and purchase-order tools point at. */
export const STOCK_TABLE_URI = "ui://stock-table";
export const REORDER_FORM_URI = "ui://reorder-form";
export const PO_CARD_URI = "ui://po-card";
export const KPI_DASHBOARD_URI = "ui://kpi-dashboard";

/**
 * Registers the four inventory widgets as `ui://` resources. Each tool that
 * should render a widget references its URI in `_meta.ui.resourceUri`
 * (see `registerInventoryTools` / `registerPurchaseOrderTools`).
 *
 * @param server - The MCP server to register the resources on.
 */
export function registerInventoryWidgets(server: McpServer): void {
  registerAppResource(
    server,
    "Stock Table",
    STOCK_TABLE_URI,
    {
      description:
        "Sortable, filterable stock table with low-stock highlighting and pagination hints.",
    },
    async () => ({
      contents: [
        {
          uri: STOCK_TABLE_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: STOCK_TABLE_HTML,
        },
      ],
    })
  );

  registerAppResource(
    server,
    "Stock Movement Form",
    REORDER_FORM_URI,
    {
      description:
        "Editable stock movement form: pre-filled from the tool input, submits the confirmed movement.",
    },
    async () => ({
      contents: [
        {
          uri: REORDER_FORM_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: REORDER_FORM_HTML,
        },
      ],
    })
  );

  registerAppResource(
    server,
    "Purchase Order Card",
    PO_CARD_URI,
    {
      description:
        "Purchase order detail with per-line receiving progress, or a compact order list.",
    },
    async () => ({
      contents: [
        {
          uri: PO_CARD_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: PO_CARD_HTML,
        },
      ],
    })
  );

  registerAppResource(
    server,
    "Inventory Dashboard",
    KPI_DASHBOARD_URI,
    {
      description:
        "KPI cards (products, suppliers, pending orders, low stock) with a per-warehouse bar chart.",
    },
    async () => ({
      contents: [
        {
          uri: KPI_DASHBOARD_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: KPI_DASHBOARD_HTML,
        },
      ],
    })
  );
}

// GraphQL field lists. Plain strings (not GraphQL fragments) so the same text can be
// used in normal queries and in bulk operations.

export const ORDER_FIELDS = `
  id
  legacyResourceId
  name
  createdAt
  updatedAt
  processedAt
  cancelledAt
  cancelReason
  closedAt
  displayFinancialStatus
  displayFulfillmentStatus
  paymentGatewayNames
  note
  tags
  phone
  customer { id displayName }
  shippingAddress { name address1 address2 city province zip country phone }
  subtotalPriceSet { shopMoney { amount currencyCode } }
  totalDiscountsSet { shopMoney { amount } }
  totalShippingPriceSet { shopMoney { amount } }
  totalTaxSet { shopMoney { amount } }
  totalPriceSet { shopMoney { amount } }
  currentTotalPriceSet { shopMoney { amount } }
  totalRefundedSet { shopMoney { amount } }
  fulfillments(first: 5) {
    id
    status
    displayStatus
    createdAt
    deliveredAt
    trackingInfo(first: 3) { company number url }
  }
  refunds(first: 10) {
    id
    createdAt
    note
    totalRefundedSet { shopMoney { amount } }
  }
`;

export const LINE_ITEM_FIELDS = `
  id
  title
  variantTitle
  sku
  quantity
  currentQuantity
  variant { id }
  product { id }
  originalUnitPriceSet { shopMoney { amount } }
  totalDiscountSet { shopMoney { amount } }
`;

// Normal paginated query (used for "since last sync" updates).
// Page size is small on purpose: Shopify rejects single queries costing > 1000 points.
export const ORDERS_PAGE_QUERY = `#graphql
  query OrdersPage($first: Int!, $after: String, $query: String) {
    orders(first: $first, after: $after, query: $query, sortKey: UPDATED_AT) {
      pageInfo { hasNextPage endCursor }
      nodes {
        ${ORDER_FIELDS}
        lineItems(first: 30) { nodes { ${LINE_ITEM_FIELDS} } }
      }
    }
  }
`;

export const ORDER_BY_ID_QUERY = `#graphql
  query OrderById($id: ID!) {
    order(id: $id) {
      ${ORDER_FIELDS}
      lineItems(first: 100) { nodes { ${LINE_ITEM_FIELDS} } }
    }
  }
`;

// Bulk operation (full history import). Bulk queries use edges/node and no `first` on connections.
export const BULK_ORDERS_QUERY = `
  {
    orders {
      edges {
        node {
          ${ORDER_FIELDS}
          lineItems {
            edges { node { ${LINE_ITEM_FIELDS} } }
          }
        }
      }
    }
  }
`;

export const BULK_RUN_MUTATION = `#graphql
  mutation RunBulk($query: String!) {
    bulkOperationRunQuery(query: $query) {
      bulkOperation { id status }
      userErrors { field message }
    }
  }
`;

export const BULK_STATUS_QUERY = `#graphql
  query BulkStatus($id: ID!) {
    node(id: $id) {
      ... on BulkOperation {
        id
        status
        errorCode
        objectCount
        url
        partialDataUrl
      }
    }
  }
`;

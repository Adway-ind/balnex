/**
 * Return a product's average cost for each unit after stock is added.
 *
 * `stock` is what the shop has now, and `added` is what is being added. Both
 * are { quantity, cost }, where `cost` is for one unit.
 *
 * The result isn't rounded, because the database does that. If you're adding
 * stock more than once, use this result for the next one.
 */
function getAverageCost(stock, added) {
  const quantity = stock.quantity + added.quantity;

  return quantity > 0
    ? (stock.quantity * stock.cost + added.quantity * added.cost) / quantity
    : added.cost;
}

module.exports = { getAverageCost };

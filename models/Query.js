const mongoose = require("mongoose");

const QuerySchema = new mongoose.Schema({
  userId: String,
  word: String,
  date: { type: Date, default: Date.now }
});

module.exports = mongoose.model("Query", QuerySchema);

const mongoose = require("mongoose");

const RhymeCacheSchema = new mongoose.Schema({
  word: {
    type: String,
    required: true,
    unique: true,
    index: true,
  },
  rhymes: {
    type: [String],
    required: true,
  },
  createdAt: {
    type: Date,
    default: Date.now,
    expires: "30d",
  },
});

module.exports = mongoose.model("RhymeCache", RhymeCacheSchema);

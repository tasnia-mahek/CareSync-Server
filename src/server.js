import "./config/load-environment.js";
import app from "./app.js";
import { connectDatabase } from "./config/database.js";

const port = Number(process.env.PORT) || 4000;

await connectDatabase();

app.listen(port, () => {
  console.log(`CareSync API listening on port ${port}`);
});


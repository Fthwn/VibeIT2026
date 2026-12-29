import { app } from './app.js';

app.get('/', (req, res) => {
  res.send('Backend berhasil jalan!');
});

if (process.env.NODE_ENV !== 'production') {
  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, () => {
    console.log(`SoftSmith API listening on http://localhost:${PORT}`);
  });
}

export default app;

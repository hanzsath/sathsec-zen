try {
  const response = await fetch('http://127.0.0.1:4000/api/v1/health/live');
  if (!response.ok) process.exitCode = 1;
} catch {
  process.exitCode = 1;
}

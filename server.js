const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const fs = require('fs').promises;
const path = require('path');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

const SECRET_KEY = 'your-secret-key'; // Replace with a secure key in production
const USERS_FILE = path.join(__dirname, 'users.json');
const TASKS_FILE = path.join(__dirname, 'tasks.json');

// Middleware to verify JWT
async function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Access denied' });

  try {
    const decoded = jwt.verify(token, SECRET_KEY);
    req.user = decoded;
    next();
  } catch (e) {
    res.status(403).json({ error: 'Invalid token' });
  }
}

// Initialize data files
async function initDataFiles() {
  try {
    await fs.access(USERS_FILE);
  } catch {
    await fs.writeFile(USERS_FILE, JSON.stringify([]));
  }
  try {
    await fs.access(TASKS_FILE);
  } catch {
    await fs.writeFile(TASKS_FILE, JSON.stringify({}));
  }
}

// Load users
async function loadUsers() {
  const data = await fs.readFile(USERS_FILE, 'utf8');
  return JSON.parse(data);
}

// Save users
async function saveUsers(users) {
  await fs.writeFile(USERS_FILE, JSON.stringify(users, null, 2));
}

// Load tasks
async function loadTasks() {
  const data = await fs.readFile(TASKS_FILE, 'utf8');
  return JSON.parse(data);
}

// Save tasks
async function saveTasks(tasks) {
  await fs.writeFile(TASKS_FILE, JSON.stringify(tasks, null, 2));
}

// Routes
app.post('/api/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password required' });
  }

  const users = await loadUsers();
  let user = users.find(u => u.email === email.toLowerCase());

  if (!user) {
    // Auto-register for simplicity (in production, add a separate registration endpoint)
    const hashedPassword = await bcrypt.hash(password, 10);
    user = { email: email.toLowerCase(), password: hashedPassword };
    users.push(user);
    await saveUsers(users);
  } else if (!(await bcrypt.compare(password, user.password))) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const token = jwt.sign({ email: user.email }, SECRET_KEY, { expiresIn: '1h' });
  res.json({ token });
});

app.get('/api/me', authenticateToken, (req, res) => {
  res.json({ email: req.user.email });
});

app.get('/api/tasks', authenticateToken, async (req, res) => {
  const tasksData = await loadTasks();
  const userTasks = tasksData[req.user.email] || { tasks: [], deletedTasks: [], points: 0 };
  res.json(userTasks);
});

app.post('/api/tasks', authenticateToken, async (req, res) => {
  const task = req.body;
  const tasksData = await loadTasks();
  if (!tasksData[req.user.email]) {
    tasksData[req.user.email] = { tasks: [], deletedTasks: [], points: 0 };
  }
  tasksData[req.user.email].tasks.push(task);
  await saveTasks(tasksData);
  res.status(201).json(task);
});

app.patch('/api/tasks/:id', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const updates = req.body;
  const tasksData = await loadTasks();
  const userTasks = tasksData[req.user.email];
  if (!userTasks) return res.status(404).json({ error: 'Tasks not found' });

  const task = userTasks.tasks.find(t => t.id == id);
  if (!task) return res.status(404).json({ error: 'Task not found' });

  Object.assign(task, updates);
  await saveTasks(tasksData);
  res.json(task);
});

app.delete('/api/tasks/:id', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const tasksData = await loadTasks();
  const userTasks = tasksData[req.user.email];
  if (!userTasks) return res.status(404).json({ error: 'Tasks not found' });

  const idx = userTasks.tasks.findIndex(t => t.id == id);
  if (idx === -1) return res.status(404).json({ error: 'Task not found' });

  const task = userTasks.tasks.splice(idx, 1)[0];
  userTasks.deletedTasks.push({ ...task, deletedAt: Date.now() });
  await saveTasks(tasksData);
  res.status(204).send();
});

app.post('/api/tasks/clear-completed', authenticateToken, async (req, res) => {
  const tasksData = await loadTasks();
  const userTasks = tasksData[req.user.email];
  if (!userTasks) return res.status(404).json({ error: 'Tasks not found' });

  const completed = userTasks.tasks.filter(t => t.status === 'completed');
  userTasks.tasks = userTasks.tasks.filter(t => t.status !== 'completed');
  userTasks.deletedTasks.push(...completed.map(t => ({ ...t, deletedAt: Date.now() })));
  await saveTasks(tasksData);
  res.status(204).send();
});

app.post('/api/tasks/empty-trash', authenticateToken, async (req, res) => {
  const tasksData = await loadTasks();
  const userTasks = tasksData[req.user.email];
  if (!userTasks) return res.status(404).json({ error: 'Tasks not found' });

  userTasks.deletedTasks = [];
  await saveTasks(tasksData);
  res.status(204).send();
});

app.post('/api/tasks/restore/:id', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const tasksData = await loadTasks();
  const userTasks = tasksData[req.user.email];
  if (!userTasks) return res.status(404).json({ error: 'Tasks not found' });

  const idx = userTasks.deletedTasks.findIndex(t => t.id == id);
  if (idx === -1) return res.status(404).json({ error: 'Task not found' });

  const task = userTasks.deletedTasks.splice(idx, 1)[0];
  userTasks.tasks.push({ ...task, deletedAt: null });
  await saveTasks(tasksData);
  res.status(200).json(task);
});

app.delete('/api/tasks/trash/:id', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const tasksData = await loadTasks();
  const userTasks = tasksData[req.user.email];
  if (!userTasks) return res.status(404).json({ error: 'Tasks not found' });

  const idx = userTasks.deletedTasks.findIndex(t => t.id == id);
  if (idx === -1) return res.status(404).json({ error: 'Task not found' });

  userTasks.deletedTasks.splice(idx, 1);
  await saveTasks(tasksData);
  res.status(204).send();
});

// Start server
const PORT = process.env.PORT || 3000;
initDataFiles().then(() => {
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
});
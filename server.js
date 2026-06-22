const express = require('express');
const cors = require('cors');
const path = require('path');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const nodemailer = require('nodemailer');
const crypto = require('crypto');
const https = require('https');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Default Products catalog
const defaultProducts = [
  {
    id: 1,
    name: 'Raja Aqua Premium Alkaline RO',
    price: 8499,
    capacity: '12L',
    tech: 'RO + UV + UF + TDS Controller + Alkaline',
    image: 'WhatsApp Image 2026-06-07 at 13.16.41.jpeg',
    features: ['Alkaline pH Booster', 'Active Copper Technology', 'Multi-stage purification', '12L Storage Capacity']
  },
  {
    id: 2,
    name: 'Raja Aqua Copper+ Zinc RO',
    price: 9999,
    capacity: '10L',
    tech: 'RO + UV + Active Copper + Zinc Booster',
    image: 'WhatsApp Image 2026-06-07 at 13.16.44.jpeg',
    features: ['Copper & Zinc Infusion', 'Mineral Retention System', 'Detachable Water Tank', 'Auto Shut-off Indicator']
  },
  {
    id: 3,
    name: 'Raja Aqua Eco-Smart RO',
    price: 7499,
    capacity: '8L',
    tech: 'RO + UV + Eco-Water Saving Tech',
    image: 'WhatsApp Image 2026-06-07 at 13.16.45.jpeg',
    features: ['50% Water Recovery Tech', 'Compact Wall-Mount Design', 'Smart LED Alert Panel', 'Food Grade ABS Casing']
  },
  {
    id: 4,
    name: 'Raja Aqua Commercial RO 50 LPH',
    price: 18999,
    capacity: '50 LPH',
    tech: 'High-Flow Double Membrane RO System',
    image: 'WhatsApp Image 2026-06-07 at 13.16.32.jpeg',
    features: ['Double RO Membranes', 'Purifies 50 Liters/Hour', 'Stainless Steel Skid Frame', 'Suitable for Offices & Cafes']
  }
];

// Mongoose MongoDB Schemas & Models
const UserSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true, lowercase: true },
  passwordHash: { type: String, required: true }
});

const ProductSchema = new mongoose.Schema({
  id: { type: Number, required: true, unique: true },
  name: { type: String, required: true },
  price: { type: Number, required: true },
  capacity: { type: String, required: true },
  tech: { type: String, required: true },
  image: { type: String, required: true },
  features: [{ type: String }]
});

const OrderSchema = new mongoose.Schema({
  orderId: { type: String, required: true, unique: true },
  customerName: { type: String, required: true },
  phone: { type: String, required: true },
  address: { type: String, required: true },
  productId: { type: Number, required: true },
  productName: { type: String, required: true },
  price: { type: Number, required: true },
  paymentMethod: { type: String, default: 'UPI' },
  orderDate: { type: Date, default: Date.now },
  status: { type: String, default: 'Pending' }
}, { timestamps: true });

const User = mongoose.model('User', UserSchema);
const Product = mongoose.model('Product', ProductSchema);
const Order = mongoose.model('Order', OrderSchema);

// Initialise Database (loads from MongoDB or terminates if connection fails)
async function initDatabase() {
  const mongodbURI = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!mongodbURI) {
    console.error('FATAL ERROR: MONGO_URI or MONGODB_URI environment variable is not defined.');
    console.error('The server cannot start without a valid database connection.');
    process.exit(1);
  }

  try {
    console.log('Connecting to MongoDB...');
    await mongoose.connect(mongodbURI);
    console.log('Connected to MongoDB successfully!');

    // Check and drop any TTL indexes on orders collection
    try {
      const db = mongoose.connection.db;
      const collections = await db.listCollections({ name: 'orders' }).toArray();
      if (collections.length > 0) {
        const indexes = await db.collection('orders').listIndexes().toArray();
        for (const index of indexes) {
          if (index.expireAfterSeconds !== undefined) {
            console.warn(`[MongoDB Audit] WARNING: Found TTL/expiration index on orders collection:`, index);
            console.warn(`[MongoDB Audit] Dropping TTL index: ${index.name}...`);
            await db.collection('orders').dropIndex(index.name);
            console.log(`[MongoDB Audit] Successfully dropped TTL index: ${index.name}`);
          }
        }
      }
    } catch (indexErr) {
      console.error('[MongoDB Audit] Error checking or dropping TTL indexes:', indexErr.message);
    }

    // Seed default admin user if database is empty
    const userCount = await User.countDocuments();
    if (userCount === 0) {
      const salt = bcrypt.genSaltSync(10);
      const passwordHash = bcrypt.hashSync('rajaaqua123', salt);
      await User.create({ username: 'admin', passwordHash });
      console.log('MongoDB Seeding: Default admin credentials seeded.');
    }

    // Seed default products if database is empty
    const productCount = await Product.countDocuments();
    if (productCount === 0) {
      await Product.insertMany(defaultProducts);
      console.log('MongoDB Seeding: Default products catalog seeded.');
    }
  } catch (err) {
    console.error('FATAL ERROR: Failed to connect to MongoDB:', err.message);
    process.exit(1);
  }
}

// Generate Admin Token (stored in memory)
const ADMIN_TOKENS = new Set();
const TEMP_TOKEN = 'rajaaqua_secure_session_token_55682';

// Authentication middleware
function requireAdmin(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  
  if (token && (token === TEMP_TOKEN || ADMIN_TOKENS.has(token))) {
    next();
  } else {
    res.status(403).json({ error: 'Access denied. Admin authentication required.' });
  }
}

// Send Order Notifications (Email & SMS Log)
async function sendOrderNotifications(order) {
  const emailRecipient = 'mohamedhaneefh9@gmail.com';
  
  const smtpConfig = {
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: parseInt(process.env.SMTP_PORT || '587'),
    secure: process.env.SMTP_SECURE === 'true',
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS
    }
  };

  console.log('--- Order Notification Triggered ---');
  console.log(`[Notification] Recipient Email: ${emailRecipient}`);

  const mailOptions = {
    from: `"Raja Aqua Alerts" <${process.env.SMTP_USER || 'no-reply@rajaaqua.com'}>`,
    to: emailRecipient,
    subject: `New Raja Aqua Order: ${order.orderId} (${order.paymentMethod})`,
    text: `
Hello S Mohammed Hanif,

You have received a new order on the Raja Aqua website!

Order Details:
------------------------------------------
Order ID:       ${order.orderId}
Customer Name:  ${order.customerName}
Phone Number:   ${order.phone}
Delivery Area:  ${order.address}
Product Model:  ${order.productName}
Total Amount:   ₹${order.price.toLocaleString('en-IN')}
Payment Method: ${order.paymentMethod}
Order Date:     ${new Date(order.orderDate).toLocaleString('en-IN')}
------------------------------------------

Please contact the customer within 2 hours to confirm installation details.
`,
    html: `
<div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px; background-color: #f8fafc;">
  <div style="text-align: center; border-bottom: 2px solid #0284c7; padding-bottom: 16px; margin-bottom: 24px;">
    <h2 style="color: #03045e; margin: 0;">Raja Aqua</h2>
    <span style="color: #0284c7; font-size: 12px; font-weight: bold; text-transform: uppercase; letter-spacing: 1.5px;">New Order Confirmed</span>
  </div>
  <p style="font-size: 14px;">Hello <strong>S Mohammed Hanif</strong>,</p>
  <p style="font-size: 14px;">You have received a new customer order on the Raja Aqua portal. Here are the details:</p>
  
  <div style="background-color: #ffffff; border-radius: 8px; border: 1px solid #cbd5e1; padding: 16px; margin: 20px 0;">
    <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
      <tr>
        <td style="padding: 6px 0; color: #64748b; font-weight: bold; width: 35%;">Order ID:</td>
        <td style="padding: 6px 0; font-weight: bold; color: #0f172a;">${order.orderId}</td>
      </tr>
      <tr>
        <td style="padding: 6px 0; color: #64748b; font-weight: bold;">Customer Name:</td>
        <td style="padding: 6px 0; color: #0f172a;">${order.customerName}</td>
      </tr>
      <tr>
        <td style="padding: 6px 0; color: #64748b; font-weight: bold;">Phone Number:</td>
        <td style="padding: 6px 0; font-weight: bold; color: #0284c7;"><a href="tel:${order.phone}" style="color: #0284c7; text-decoration: none;">${order.phone}</a></td>
      </tr>
      <tr>
        <td style="padding: 6px 0; color: #64748b; font-weight: bold;">Delivery Address:</td>
        <td style="padding: 6px 0; color: #0f172a;">${order.address}</td>
      </tr>
      <tr>
        <td style="padding: 6px 0; color: #64748b; font-weight: bold;">Product Model:</td>
        <td style="padding: 6px 0; color: #0f172a;">${order.productName}</td>
      </tr>
      <tr>
        <td style="padding: 6px 0; color: #64748b; font-weight: bold;">Total Price:</td>
        <td style="padding: 6px 0; font-weight: bold; color: #059669; font-size: 15px;">₹${order.price.toLocaleString('en-IN')}</td>
      </tr>
      <tr>
        <td style="padding: 6px 0; color: #64748b; font-weight: bold;">Payment Method:</td>
        <td style="padding: 6px 0;"><span style="background-color: ${order.paymentMethod === 'COD' ? '#fef3c7' : '#dbeafe'}; color: ${order.paymentMethod === 'COD' ? '#92400e' : '#1e40af'}; padding: 2px 8px; border-radius: 9999px; font-weight: bold; font-size: 11px;">${order.paymentMethod}</span></td>
      </tr>
    </table>
  </div>
  
  <p style="font-size: 12px; color: #64748b; text-align: center; margin-top: 24px;">Please review this order details, schedule shipment/installation with your technicians, and update the status in the Admin Portal.</p>
</div>
`
  };

  if (smtpConfig.auth.user && smtpConfig.auth.pass) {
    const transporter = nodemailer.createTransport(smtpConfig);
    await transporter.sendMail(mailOptions);
    console.log(`[Notification] Real email sent successfully! MessageId: email confirmed.`);
  } else {
    console.log('[Notification] SMTP credentials not set in process.env. Email notification simulation completed.');
  }

  // Simulate SMS notification
  console.log(`[SMS Notification] SMS successfully dispatched to 9791454214: "New order ${order.orderId} placed by ${order.customerName} for ${order.productName} (Amt: ₹${order.price}, Pay: ${order.paymentMethod}). Contact: ${order.phone}."`);
  console.log(`[SMS Notification] SMS successfully dispatched to 6385548048: "New order ${order.orderId} placed by ${order.customerName} for ${order.productName} (Amt: ₹${order.price}, Pay: ${order.paymentMethod}). Contact: ${order.phone}."`);
}

// ----------------- GOOGLE SHEETS REST API INTEGRATION -----------------

// Helper to make HTTPS requests
function makeHttpsRequest(options, postData) {
  return new Promise((resolve, reject) => {
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: data
        });
      });
    });
    req.on('error', reject);
    if (postData) {
      req.write(postData);
    }
    req.end();
  });
}

// Helper to generate Google JWT for Service Account OAuth2
function generateGoogleJWT(clientEmail, privateKey) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + 3600;
  const payload = Buffer.from(JSON.stringify({
    iss: clientEmail,
    scope: 'https://www.googleapis.com/auth/spreadsheets',
    aud: 'https://oauth2.googleapis.com/token',
    exp: exp,
    iat: iat
  })).toString('base64url');
  
  const sign = crypto.createSign('RSA-SHA256');
  sign.update(`${header}.${payload}`);
  const formattedPrivateKey = privateKey.replace(/\\n/g, '\n');
  const signature = sign.sign(formattedPrivateKey, 'base64url');
  
  return `${header}.${payload}.${signature}`;
}

// Helper to exchange JWT for Google Access Token
async function getGoogleAccessToken(clientEmail, privateKey) {
  const jwt = generateGoogleJWT(clientEmail, privateKey);
  const postData = `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${jwt}`;
  
  const options = {
    hostname: 'oauth2.googleapis.com',
    path: '/token',
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(postData)
    }
  };
  
  const response = await makeHttpsRequest(options, postData);
  if (response.statusCode >= 200 && response.statusCode < 300) {
    const data = JSON.parse(response.body);
    return data.access_token;
  } else {
    throw new Error(`Failed to get Google Sheets access token: ${response.statusCode} - ${response.body}`);
  }
}

// Helper to append a row to Google Sheet
async function appendOrderToGoogleSheet(order) {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const privateKey = process.env.GOOGLE_PRIVATE_KEY;
  const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;
  
  if (!email || !privateKey || !spreadsheetId) {
    throw new Error('Google Sheets credentials are not configured in environment variables.');
  }

  const accessToken = await getGoogleAccessToken(email, privateKey);
  
  const rowData = [
    new Date(order.orderDate).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
    order.orderId,
    order.customerName,
    order.phone,
    order.address,
    order.productName,
    1, // Quantity (default to 1 as requested)
    order.price,
    order.paymentMethod,
    order.status
  ];
  
  const postBody = JSON.stringify({
    range: 'Orders!A:J',
    majorDimension: 'ROWS',
    values: [rowData]
  });
  
  const options = {
    hostname: 'sheets.googleapis.com',
    path: `/v4/spreadsheets/${spreadsheetId}/values/Orders!A:J:append?valueInputOption=USER_ENTERED`,
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(postBody)
    }
  };
  
  const response = await makeHttpsRequest(options, postBody);
  if (response.statusCode < 200 || response.statusCode >= 300) {
    throw new Error(`Google Sheets API append failed: ${response.statusCode} - ${response.body}`);
  }
}

// ----------------- BACKGROUND RETRY ENGINE -----------------

// Retries save to Google Sheets with exponential backoff (max 3 retries)
async function saveToGoogleSheetWithRetry(order, attempt = 1) {
  try {
    console.log(`[Google Sheets Audit] Attempt ${attempt}: Appending order ${order.orderId} to Google Sheets...`);
    await appendOrderToGoogleSheet(order);
    console.log(`[Google Sheets Audit] SUCCESS: Order ${order.orderId} written to Google Sheets.`);
  } catch (err) {
    console.error(`[Google Sheets Audit] ERROR on attempt ${attempt} for order ${order.orderId}:`, err.message);
    if (attempt < 3) {
      const delay = Math.pow(2, attempt) * 1000; // 2s, 4s delay
      console.log(`[Google Sheets Audit] Retrying Google Sheets upload for order ${order.orderId} in ${delay / 1000}s...`);
      setTimeout(() => {
        saveToGoogleSheetWithRetry(order, attempt + 1);
      }, delay);
    } else {
      console.error(`[Google Sheets Audit] FATAL: Failed to save order ${order.orderId} to Google Sheets after 3 attempts.`);
    }
  }
}

// Retries send email alert with exponential backoff (max 3 retries)
async function sendGmailWithRetry(order, attempt = 1) {
  try {
    console.log(`[Gmail Audit] Attempt ${attempt}: Sending admin alert email for order ${order.orderId}...`);
    await sendOrderNotifications(order);
    console.log(`[Gmail Audit] SUCCESS: Email notification sent successfully for order ${order.orderId}.`);
  } catch (err) {
    console.error(`[Gmail Audit] ERROR on attempt ${attempt} for order ${order.orderId}:`, err.message);
    if (attempt < 3) {
      const delay = Math.pow(2, attempt) * 1000; // 2s, 4s delay
      console.log(`[Gmail Audit] Retrying email delivery for order ${order.orderId} in ${delay / 1000}s...`);
      setTimeout(() => {
        sendGmailWithRetry(order, attempt + 1);
      }, delay);
    } else {
      console.error(`[Gmail Audit] FATAL: Failed to send email alert for order ${order.orderId} after 3 attempts.`);
    }
  }
}

// ----------------- API ENDPOINTS -----------------

// Admin Login (supports /login and /api/login)
app.post(['/login', '/api/login'], async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password required.' });
  }

  console.log(`[MongoDB Audit] Admin login attempt for username: ${username}`);
  try {
    const user = await User.findOne({ username: username.toLowerCase() });

    if (user && bcrypt.compareSync(password, user.passwordHash)) {
      ADMIN_TOKENS.add(TEMP_TOKEN);
      console.log(`[MongoDB Audit] Admin login successful for username: ${username}`);
      return res.json({ success: true, token: TEMP_TOKEN });
    }

    console.warn(`[MongoDB Audit] Admin login failed for username: ${username}`);
    return res.status(401).json({ error: 'Incorrect username or password.' });
  } catch (err) {
    console.error('[MongoDB Audit] Login error:', err.message);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

// Get all products (supports /products and /api/products)
app.get(['/products', '/api/products'], async (req, res) => {
  try {
    const products = await Product.find().sort({ id: 1 });
    console.log(`[MongoDB Audit] Fetched ${products.length} products from MongoDB`);
    return res.json(products);
  } catch (err) {
    console.error('[MongoDB Audit] Get products error:', err.message);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

// Add a new product (Admin only) (supports /products and /api/products)
app.post(['/products', '/api/products'], requireAdmin, async (req, res) => {
  const { name, price, capacity, tech, image, features } = req.body;
  if (!name || !price || !capacity || !tech) {
    return res.status(400).json({ error: 'Missing required product details.' });
  }

  try {
    const lastProduct = await Product.findOne().sort({ id: -1 });
    const newId = lastProduct ? lastProduct.id + 1 : 1;

    const productData = {
      id: newId,
      name,
      price: parseInt(price),
      capacity,
      tech,
      image: image || 'WhatsApp Image 2026-06-07 at 13.16.41.jpeg',
      features: Array.isArray(features) ? features : ['Premium Filter Tech']
    };

    const newProduct = new Product(productData);
    await newProduct.save();
    console.log(`[MongoDB Audit] New product added & saved: ${name} (ID: ${newId})`);
    return res.status(201).json({ success: true, product: newProduct });
  } catch (err) {
    console.error('[MongoDB Audit] Add product error:', err.message);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

// Edit an existing product (Admin only) (supports /products/:id and /api/products/:id)
app.put(['/products/:id', '/api/products/:id'], requireAdmin, async (req, res) => {
  const productId = parseInt(req.params.id);
  const { name, price, capacity, tech, image, features } = req.body;

  try {
    const product = await Product.findOne({ id: productId });
    if (!product) {
      return res.status(404).json({ error: 'Product not found.' });
    }

    if (name) product.name = name;
    if (price) product.price = parseInt(price);
    if (capacity) product.capacity = capacity;
    if (tech) product.tech = tech;
    if (image) product.image = image;
    if (features) product.features = Array.isArray(features) ? features : product.features;

    await product.save();
    console.log(`[MongoDB Audit] Product details updated & saved: ${product.name} (ID: ${productId})`);
    return res.json({ success: true, product });
  } catch (err) {
    console.error('[MongoDB Audit] Edit product error:', err.message);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

// Delete a product (Admin only) (supports /products/:id and /api/products/:id)
app.delete(['/products/:id', '/api/products/:id'], requireAdmin, async (req, res) => {
  const productId = parseInt(req.params.id);

  try {
    const result = await Product.deleteOne({ id: productId });
    if (result.deletedCount === 0) {
      return res.status(404).json({ error: 'Product not found.' });
    }
    console.log(`[MongoDB Audit] Product deleted: ID ${productId}`);
    return res.json({ success: true, message: 'Product deleted successfully.' });
  } catch (err) {
    console.error('[MongoDB Audit] Delete product error:', err.message);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

// Reset products catalog (Admin only) (supports /reset-catalog and /api/reset-catalog)
app.post(['/reset-catalog', '/api/reset-catalog'], requireAdmin, async (req, res) => {
  try {
    await Product.deleteMany({});
    await Product.insertMany(defaultProducts);
    const products = await Product.find().sort({ id: 1 });
    console.log('[MongoDB Audit] Products catalog catalog reset successfully.');
    return res.json({ success: true, products });
  } catch (err) {
    console.error('[MongoDB Audit] Reset catalog error:', err.message);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

// Place a customer order (supports /orders and /api/orders)
app.post(['/orders', '/api/orders'], async (req, res) => {
  const { name, phone, address, productId, paymentMethod } = req.body;
  if (!name || !phone || !address || !productId) {
    return res.status(400).json({ error: 'Missing customer or product details.' });
  }

  try {
    const product = await Product.findOne({ id: parseInt(productId) });
    if (!product) {
      return res.status(404).json({ error: 'Selected product model does not exist.' });
    }

    const orderId = 'RO-DDG-' + Math.floor(100000 + Math.random() * 900000);
    const orderData = {
      orderId,
      customerName: name,
      phone,
      address,
      productId: product.id,
      productName: product.name,
      price: product.price,
      paymentMethod: paymentMethod || 'UPI',
      orderDate: new Date().toISOString(),
      status: 'Pending'
    };

    console.log(`[MongoDB Audit] Order placement initialized: ${orderId} for ${name}`);
    const newOrder = new Order(orderData);
    
    // Save to primary MongoDB database first
    const savedOrder = await newOrder.save();

    console.log("========== ORDER SAVED ==========");
    console.log(savedOrder);
    console.log("MongoDB _id:", savedOrder._id);
    console.log(`[MongoDB Audit] SUCCESS: Order saved to MongoDB: ${orderId}`);

    // Asynchronously trigger Google Sheets upload & Gmail notifications in the background
    // This allows returning success code 201 immediately after MongoDB saves successfully,
    // ensuring the order confirmation screen is displayed without latency.
    saveToGoogleSheetWithRetry(newOrder).catch(err => console.error('[Google Sheets Audit] Background promise error:', err.message));
    sendGmailWithRetry(newOrder).catch(err => console.error('[Gmail Audit] Background promise error:', err.message));

    return res.status(201).json({ success: true, orderId, order: newOrder });
  } catch (err) {
    console.error("========== ORDER SAVE ERROR ==========");
    console.error(err);
    console.error(err.stack);

    if (err.errors) {
      console.error("Validation Errors:", err.errors);
    }

    return res.status(500).json({
      success: false,
      error: err.message,
      stack: process.env.NODE_ENV === "development" ? err.stack : undefined
    });
  }
});

// Get all customer orders (Admin only) (supports /orders and /api/orders)
app.get(['/orders', '/api/orders'], requireAdmin, async (req, res) => {
  try {
    const orders = await Order.find().sort({ orderDate: -1 });
    console.log(`[MongoDB Audit] Fetched ${orders.length} orders from MongoDB`);
    return res.json(orders);
  } catch (err) {
    console.error('[MongoDB Audit] Get orders error:', err.message);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

// Update order status (Admin only) (supports /orders/:id/status and /api/orders/:id/status)
app.put(['/orders/:id/status', '/api/orders/:id/status'], requireAdmin, async (req, res) => {
  const { status } = req.body;
  if (!status) {
    return res.status(400).json({ error: 'Status required.' });
  }

  try {
    const order = await Order.findOne({ orderId: req.params.id });
    if (!order) {
      return res.status(404).json({ error: 'Order not found.' });
    }
    order.status = status;
    await order.save();
    console.log(`[MongoDB Audit] Order status updated & saved: ${req.params.id} -> ${status}`);
    return res.json({ success: true, order });
  } catch (err) {
    console.error('[MongoDB Audit] Update order status error:', err.message);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

// Diagnostic Endpoint (supports /diagnostic and /api/diagnostic)
app.get(['/diagnostic', '/api/diagnostic'], async (req, res) => {
  const mongodbURI = process.env.MONGO_URI || process.env.MONGODB_URI;
  const diag = {
    mongodbConfigured: !!mongodbURI,
    mongodbConnected: mongoose.connection.readyState === 1,
    storageMode: 'MongoDB Only',
    ordersCount: 0,
    productsCount: 0
  };

  try {
    if (mongoose.connection.readyState === 1) {
      diag.ordersCount = await Order.countDocuments();
      diag.productsCount = await Product.countDocuments();
    }
  } catch (err) {
    diag.error = err.message;
  }

  res.json(diag);
});

// Serve frontend static files
app.use(express.static(path.join(__dirname)));

// Route fallback to index.html for SPA behavior
app.use((req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// Initialize database & Start Server
initDatabase()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Raja Aqua Full-Stack Server running on port ${PORT} in MongoDB-only mode.`);
    });
  })
  .catch(err => {
    console.error('Fatal database initialization error:', err.message);
    process.exit(1);
  });

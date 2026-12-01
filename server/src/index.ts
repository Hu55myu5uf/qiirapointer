import { networkInterfaces } from 'os';
import app from './app';
import { ensureSupportAccount } from './scripts/seedSupport';
import { sendEventReminders } from './routes/event.routes';

const PORT = Number(process.env.PORT) || 5000;

// Listen on all network interfaces (0.0.0.0) to allow connections from Expo Go during development
app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 Server running on port ${PORT}`);
    console.log(`📍 Environment: ${process.env.NODE_ENV || 'development'}`);

    let localIP = 'localhost';
    const nets = networkInterfaces();
    for (const name of Object.keys(nets)) {
        for (const net of nets[name] || []) {
            if (net.family === 'IPv4' && !net.internal) {
                localIP = net.address;
                break;
            }
        }
    }

    console.log(`🌐 Access from network: http://${localIP}:${PORT}`);
    ensureSupportAccount().catch(e => console.warn('Support seed note:', e.message));

    // Event reminders (a day before and an hour before) for everyone holding a ticket.
    // Checked every 10 minutes while the server is awake.
    setInterval(() => {
        sendEventReminders().catch(e => console.warn('Event reminder note:', e?.message));
    }, 10 * 60 * 1000);
});

export default app;

import fs from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import config from '../config/config.js';
import db from '../database/db.js';
import { auth } from '../auth/index.js';
import { verifyPassword, hashPassword, validatePasswordStrength } from '../auth/password.js';
import { logger } from '../logs/logs.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const configPath = join(__dirname, '../config/config.js');

const setupSettingsRoutes = (router) => {
    router.get('/settings', auth, (req, res) => {
        res.render('settings', { config });
    });

    // Change account password
    router.post('/settings/password', auth, async (req, res) => {
        try {
            const { currentPassword, newPassword, confirmPassword } = req.body;
            const username = req.user.username;

            if (!currentPassword || !newPassword || !confirmPassword) {
                return res.status(400).json({
                    success: false,
                    error: 'All password fields are required'
                });
            }

            if (newPassword !== confirmPassword) {
                return res.status(400).json({
                    success: false,
                    error: 'New passwords do not match'
                });
            }

            const validation = validatePasswordStrength(newPassword);
            if (!validation.valid) {
                return res.status(400).json({
                    success: false,
                    error: validation.errors.join(', ')
                });
            }

            const user = db.main.get('users')
                .find({ username })
                .value();

            if (!user || !(await verifyPassword(currentPassword, user.password))) {
                return res.status(401).json({
                    success: false,
                    error: 'Current password is incorrect'
                });
            }

            const passwordHash = await hashPassword(newPassword);

            db.main.get('users')
                .find({ username })
                .assign({ password: passwordHash, isDefault: false })
                .write();

            // Invalidate all existing sessions
            db.main.get('sessions')
                .remove({ username })
                .write();

            res.clearCookie('token');

            logger.info(`Password changed for user: ${username}`, 'system');

            return res.json({
                success: true,
                message: 'Password changed. Please log in again.'
            });
        } catch (error) {
            logger.systemError('Password change failed', error);
            return res.status(500).json({
                success: false,
                error: 'Password change failed'
            });
        }
    });

    router.get('/api/config', auth, (req, res) => {
        res.json({ success: true, config });
    });

    router.post('/api/config', auth, (req, res) => {
        try {
            const { key, value } = req.body;

            if (!key) {
                return res.json({ success: false, error: 'Key is required' });
            }

            const keys = key.split('.');
            let target = config;

            for (let i = 0; i < keys.length - 1; i++) {
                if (!target[keys[i]]) {
                    return res.json({ success: false, error: 'Invalid key path' });
                }
                target = target[keys[i]];
            }

            const lastKey = keys[keys.length - 1];

            let parsedValue = value;
            if (typeof target[lastKey] === 'number') {
                parsedValue = parseInt(value, 10);
                if (isNaN(parsedValue)) {
                    return res.json({ success: false, error: 'Invalid number value' });
                }
            } else if (typeof target[lastKey] === 'boolean') {
                parsedValue = value === 'true' || value === true;
            }

            target[lastKey] = parsedValue;

            const configContent = `// Main Configuration Module

const config = {
    port: ${config.port},
    debug: ${config.debug},
    msg: ${JSON.stringify(config.msg, null, 8)},
    limits: ${JSON.stringify(config.limits, null, 8)},
    socket: ${JSON.stringify(config.socket, null, 8)},
    rateLimit: ${JSON.stringify(config.rateLimit, null, 8)},
    build: ${JSON.stringify(config.build, null, 8)},
    security: ${JSON.stringify(config.security, null, 8)},
    logger: ${JSON.stringify(config.logger, null, 8)}
};

export default config;
`;

            fs.writeFileSync(configPath, configContent, 'utf8');
            logger.info(`Config updated: ${key}`, 'system');

            res.json({ success: true, key, value: parsedValue });
        } catch (e) {
            logger.systemError('Config update failed', e);
            res.json({ success: false, error: e.message });
        }
    });
};

const settings = { setupSettingsRoutes };

export default settings;
export { setupSettingsRoutes };
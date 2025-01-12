from flask import Flask, request, jsonify, send_from_directory
from flask_cors import CORS
import base64
import json
from typing import Tuple, Dict
import logging
import os
from cryptography.fernet import Fernet

# Configure logging
logging.basicConfig(
    level=logging.DEBUG,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s',
    handlers=[
        logging.FileHandler('debug.log'),
        logging.StreamHandler()
    ]
)
logger = logging.getLogger(__name__)

app = Flask(__name__)
CORS(app)

class SimplifiedEncryption:
    """A simplified encryption implementation for demonstration"""
    
    def __init__(self):
        pass
        
    def generate_keypair(self) -> Tuple[bytes, bytes]:
        """Generate a keypair (in this simplified version, they're the same)"""
        key = Fernet.generate_key()
        return key, key  # In this simplified version, public and private keys are the same
    
    def encrypt_message(self, message: str, key: bytes) -> bytes:
        """Encrypt a message"""
        f = Fernet(key)
        return f.encrypt(message.encode())
    
    def decrypt_message(self, ciphertext: bytes, key: bytes) -> str:
        """Decrypt a message"""
        f = Fernet(key)
        return f.decrypt(ciphertext).decode()

class QuantumSafeEncryption:
    def __init__(self):
        self.encryption = SimplifiedEncryption()
        
    def encode_data(self, data: bytes) -> str:
        """Encode bytes to base64 string"""
        return base64.b64encode(data).decode('utf-8')
    
    def decode_data(self, data: str) -> bytes:
        """Decode base64 string to bytes"""
        return base64.b64decode(data.encode('utf-8'))
    
    def generate_keys(self) -> Dict[str, str]:
        """Generate new keypair and return encoded versions"""
        try:
            logger.info("Generating new key pair")
            public_key, private_key = self.encryption.generate_keypair()
            return {
                'public_key': self.encode_data(public_key),
                'private_key': self.encode_data(private_key)
            }
        except Exception as e:
            logger.error(f"Key generation failed: {str(e)}")
            raise

    def encrypt_message(self, message: str, public_key: str) -> Dict[str, str]:
        """Encrypt a message"""
        try:
            logger.info("Starting message encryption")
            key = self.decode_data(public_key)
            ciphertext = self.encryption.encrypt_message(message, key)
            
            encoded_ciphertext = self.encode_data(ciphertext)
            return {
                'ciphertext': encoded_ciphertext,
                'encrypted_message': encoded_ciphertext
            }
        except Exception as e:
            logger.error(f"Encryption failed: {str(e)}")
            raise

    def decrypt_message(self, encrypted_data: Dict[str, str], private_key: str) -> str:
        """Decrypt a message"""
        try:
            logger.info("Starting message decryption")
            key = self.decode_data(private_key)
            ciphertext = self.decode_data(encrypted_data['encrypted_message'])
            
            decrypted_message = self.encryption.decrypt_message(ciphertext, key)
            return decrypted_message
        except Exception as e:
            logger.error(f"Decryption failed: {str(e)}")
            raise

# Initialize encryption
encryption = QuantumSafeEncryption()

@app.route('/')
def serve_index():
    """Serve the index.html file"""
    return send_from_directory('.', 'index.html')

@app.route('/api/generate-keys', methods=['GET'])
def generate_keys():
    """Generate a new keypair"""
    try:
        keys = encryption.generate_keys()
        logger.info("Keys generated successfully")
        return jsonify(keys)
    except Exception as e:
        logger.error(f"Error in generate_keys route: {str(e)}")
        return jsonify({'error': str(e)}), 500

@app.route('/api/encrypt', methods=['POST'])
def encrypt():
    """Encrypt a message using a public key"""
    try:
        if not request.is_json:
            return jsonify({'error': 'Request must be JSON'}), 400
        
        data = request.json
        if not data or 'message' not in data or 'public_key' not in data:
            return jsonify({'error': 'Missing required data'}), 400
        
        logger.info("Encrypting message")
        result = encryption.encrypt_message(data['message'], data['public_key'])
        logger.info("Message encrypted successfully")
        return jsonify(result)
    except Exception as e:
        logger.error(f"Error in encrypt route: {str(e)}")
        return jsonify({'error': str(e)}), 500

@app.route('/api/decrypt', methods=['POST'])
def decrypt():
    """Decrypt a message using a private key"""
    try:
        if not request.is_json:
            return jsonify({'error': 'Request must be JSON'}), 400
        
        data = request.json
        if not data or 'encrypted_data' not in data or 'private_key' not in data:
            return jsonify({'error': 'Missing required data'}), 400
        
        logger.info("Decrypting message")
        logger.info(f"Encrypted data: {data['encrypted_data']}")  # Debug log
        
        decrypted_message = encryption.decrypt_message(
            data['encrypted_data'],
            data['private_key']
        )
        logger.info("Message decrypted successfully")
        return jsonify({'decrypted_message': decrypted_message})
    except Exception as e:
        logger.error(f"Error in decrypt route: {str(e)}")
        return jsonify({'error': str(e)}), 500

# Error handlers
@app.errorhandler(400)
def bad_request(error):
    """Handle 400 Bad Request errors"""
    return jsonify({'error': str(error)}), 400

@app.errorhandler(404)
def not_found(error):
    """Handle 404 Not Found errors"""
    return jsonify({'error': str(error)}), 404

@app.errorhandler(500)
def internal_server_error(error):
    """Handle 500 Internal Server Error"""
    logger.error(f"Internal server error: {error}")
    return jsonify({'error': str(error)}), 500

# Add CORS headers to all responses
@app.after_request
def after_request(response):
    """Add CORS headers to all responses"""
    response.headers.add('Access-Control-Allow-Origin', '*')
    response.headers.add('Access-Control-Allow-Headers', 'Content-Type,Authorization')
    response.headers.add('Access-Control-Allow-Methods', 'GET,PUT,POST,DELETE')
    return response

if __name__ == '__main__':
    logger.info("Starting server on port 8442")
    app.run(host='0.0.0.0', port=8442)
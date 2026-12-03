import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';

import axios from 'axios';
import API_BASE_URL from './config/api';
import { auth } from './Pages/Home/firebaseConfig';
import { installTokenRetry } from './config/tokenRetry';

installTokenRetry(axios, auth, API_BASE_URL);

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);


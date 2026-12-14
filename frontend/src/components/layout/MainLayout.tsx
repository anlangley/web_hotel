import React from 'react';
import { Outlet } from 'react-router-dom';
import { Header } from './Header';
import { Footer } from './Footer';
import { AiChatWidget } from '../chat/AiChatWidget';

export const MainLayout: React.FC = () => {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
      <Header />
      <main style={{ flex: 1, paddingBottom: 'var(--spacing-huge)' }}>
        <Outlet />
      </main>
      <Footer />
      <AiChatWidget />
    </div>
  );
};

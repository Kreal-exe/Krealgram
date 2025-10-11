import React, { useState } from 'react';
import GuestSidebar from '../Sidebar/GuestSidebar';
import GuestAuthModal from '../common/GuestAuthModal';
import GuestMobileNavigation from '../Navigation/GuestMobileNavigation';

const GuestPageShell = ({
  renderContent,
  setIsAuthenticated,
  setUser,
  fetchUnreadCount
}) => {
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);

  const openAuthModal = () => setIsAuthModalOpen(true);
  const closeAuthModal = () => setIsAuthModalOpen(false);

  return (
    <>
      <div className="main-layout">
        <GuestSidebar onRequireAuth={openAuthModal} />
        <main className="main-content main-content-with-sidebar">
          {typeof renderContent === 'function'
            ? renderContent({ openAuthModal })
            : null}
        </main>
      </div>
      <GuestMobileNavigation onRequireAuth={openAuthModal} />
      <GuestAuthModal
        isOpen={isAuthModalOpen}
        onClose={closeAuthModal}
        setIsAuthenticated={setIsAuthenticated}
        setUser={setUser}
        fetchUnreadCount={fetchUnreadCount}
      />
    </>
  );
};

export default GuestPageShell;

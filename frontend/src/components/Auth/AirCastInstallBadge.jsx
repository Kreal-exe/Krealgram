import React from 'react';
import { Link } from 'react-router-dom';

const AirCastInstallBadge = () => {
  return (
    <Link
      to="/aircast-install"
      className="aircast-install-badge"
      aria-label="Install AirCast on this device"
      title="Install AirCast"
    >
      <img
        src="/aircast/aircast-icon.png"
        alt=""
        className="aircast-install-badge-icon"
      />
      <span className="aircast-install-badge-label">AirCast</span>
    </Link>
  );
};

export default AirCastInstallBadge;

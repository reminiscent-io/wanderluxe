import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import TravelAtlasView from './TravelAtlasView';
import { useTravelAtlas, type AtlasSourceTrip } from './useTravelAtlas';

export interface TravelAtlasProps {
  trips: AtlasSourceTrip[];
  className?: string;
}

/** The My Trips atlas: every trip on a globe, with routes drawn from home. */
const TravelAtlas: React.FC<TravelAtlasProps> = ({ trips, className }) => {
  const navigate = useNavigate();
  const { session } = useAuth();
  const { model, today, loading, homeMissing } = useTravelAtlas(trips, session?.user?.id);

  return (
    <TravelAtlasView
      model={model}
      today={today}
      loading={loading}
      homeMissing={homeMissing}
      onOpenTrip={(tripId) => navigate(`/trip/${tripId}`)}
      className={className}
    />
  );
};

export default TravelAtlas;

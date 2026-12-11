-- Flessen per wijn én status: de wijnlijst telt per wijn de flessen "in de kelder". Met alleen idx_bottles_status
-- las elke deelvraag alle kelderflessen (± 60.000 gelezen rijen per keer dat de lijst laadt); met deze index alleen
-- de flessen van die ene wijn.
CREATE INDEX IF NOT EXISTS idx_bottles_wine_status ON bottles(wine_id, status);

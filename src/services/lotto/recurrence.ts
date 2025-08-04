import { collection, addDoc, getDocs, query, where, Timestamp } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { LottoEvent } from './types';
import { LottoService } from '.';
import { ServerTimeService } from '../serverTime';

export class LottoRecurrenceService {
  private static COLLECTION_NAME = 'lottos';

  /**
   * Vérifie et crée les lottos récurrents basés sur la fréquence configurée
   */
  static async checkAndCreateRecurringLottos(): Promise<void> {
    try {
      console.log('Vérification des lottos récurrents...');
      const now = ServerTimeService.getServerTime();
      
      // Récupérer tous les lottos terminés avec une fréquence
      const lottosRef = collection(db, this.COLLECTION_NAME);
      const q = query(
        lottosRef,
        where('status', '==', 'completed'),
        where('frequency', 'in', ['daily', 'weekly', 'yearly'])
      );
      
      const querySnapshot = await getDocs(q);
      const lottos = querySnapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      })) as LottoEvent[];
      
      console.log(`Trouvé ${lottos.length} lottos récurrents terminés`);
      
      // Pour chaque lotto récurrent terminé, vérifier s'il faut créer un nouveau lotto
      for (const lotto of lottos) {
        await this.processRecurringLotto(lotto);
      }
      
      console.log('Vérification des lottos récurrents terminée');
    } catch (error) {
      console.error('Erreur lors de la vérification des lottos récurrents:', error);
    }
  }
  
  /**
   * Traite un lotto récurrent et crée le prochain si nécessaire
   */
  private static async processRecurringLotto(lotto: LottoEvent): Promise<void> {
    try {
      const now = ServerTimeService.getServerTime();
      const endDate = new Date(lotto.endDate);
      
      // Vérifier si le lotto est terminé et si un nouveau lotto doit être créé
      if (now > endDate) {
        // Vérifier si un lotto récurrent a déjà été créé
        const nextLottoExists = await this.checkIfNextLottoExists(lotto);
        
        if (!nextLottoExists) {
          console.log(`Création d'un nouveau lotto récurrent pour ${lotto.eventName}`);
          await this.createNextRecurringLotto(lotto);
        }
      }
    } catch (error) {
      console.error(`Erreur lors du traitement du lotto récurrent ${lotto.id}:`, error);
    }
  }
  
  /**
   * Vérifie si un lotto récurrent a déjà été créé
   */
  private static async checkIfNextLottoExists(lotto: LottoEvent): Promise<boolean> {
    try {
      // Calculer les dates du prochain lotto
      const { nextStartDate, nextEndDate } = this.calculateNextDates(lotto);
      
      // Convertir les dates en chaînes ISO pour la comparaison
      const nextStartDateISO = nextStartDate.toISOString();
      const nextEndDateISO = nextEndDate.toISOString();
      
      // Requête pour trouver un lotto avec le même nom et des dates proches
      const lottosRef = collection(db, this.COLLECTION_NAME);
      const q = query(
        lottosRef,
        where('eventName', '==', lotto.eventName),
        where('frequency', '==', lotto.frequency)
      );
      
      const querySnapshot = await getDocs(q);
      
      // Vérifier si l'un des lottos trouvés a des dates correspondantes
      for (const doc of querySnapshot.docs) {
        const existingLotto = doc.data() as LottoEvent;
        const existingStartDate = new Date(existingLotto.startDate);
        const existingEndDate = new Date(existingLotto.endDate);
        
        // Vérifier si les dates sont proches (à 1 minute près)
        const startDateDiff = Math.abs(existingStartDate.getTime() - nextStartDate.getTime());
        const endDateDiff = Math.abs(existingEndDate.getTime() - nextEndDate.getTime());
        
        if (startDateDiff < 60000 && endDateDiff < 60000) {
          console.log(`Lotto récurrent déjà créé: ${existingLotto.eventName} (${existingLotto.startDate} - ${existingLotto.endDate})`);
          return true;
        }
      }
      
      return false;
    } catch (error) {
      console.error(`Erreur lors de la vérification de l'existence du prochain lotto pour ${lotto.id}:`, error);
      return true; // En cas d'erreur, supposer que le lotto existe déjà pour éviter les doublons
    }
  }
  
  /**
   * Crée le prochain lotto récurrent
   */
  private static async createNextRecurringLotto(lotto: LottoEvent): Promise<string> {
    try {
      // Calculer les dates du prochain lotto
      const { nextStartDate, nextEndDate } = this.calculateNextDates(lotto);
      
      // Créer le nouveau lotto avec les mêmes paramètres mais des dates mises à jour
      const newLottoData: Omit<LottoEvent, 'id' | 'createdAt' | 'status'> = {
        eventName: lotto.eventName,
        startDate: nextStartDate.toISOString(),
        endDate: nextEndDate.toISOString(),
        ticketPrice: lotto.ticketPrice,
        currency: lotto.currency,
        frequency: lotto.frequency,
        numbersToSelect: lotto.numbersToSelect,
        gridsPerTicket: lotto.gridsPerTicket,
        isEnabled: lotto.isEnabled !== false // Conserver l'état d'activation
      };
      
      console.log(`Création du prochain lotto récurrent: ${newLottoData.eventName} (${newLottoData.startDate} - ${newLottoData.endDate})`);
      
      const newLottoId = await LottoService.createLotto(newLottoData);
      console.log(`Nouveau lotto récurrent créé avec l'ID ${newLottoId}`);
      return newLottoId;
    } catch (error) {
      console.error(`Erreur lors de la création du prochain lotto récurrent pour ${lotto.id}:`, error);
      throw error;
    }
  }
  
  /**
   * Calcule les dates du prochain lotto en fonction de la fréquence
   */
  private static calculateNextDates(lotto: LottoEvent): { nextStartDate: Date, nextEndDate: Date } {
    const now = new Date(ServerTimeService.getServerTimeISO()); // Utiliser la date UTC comme référence
    const startDate = new Date(lotto.startDate);
    const endDate = new Date(lotto.endDate);
    const duration = endDate.getTime() - startDate.getTime(); // Durée en millisecondes
    
    let nextStartDate: Date;
    let nextEndDate: Date;
    
    switch (lotto.frequency) {
      case 'daily':
        // Pour les lottos quotidiens, utiliser la date UTC comme base
        nextStartDate = new Date(now);
        // Conserver les heures, minutes et secondes du lotto original
        nextStartDate.setHours(startDate.getHours(), startDate.getMinutes(), startDate.getSeconds(), 0);
        
        // Si l'heure de début est déjà passée aujourd'hui, commencer demain
        if (nextStartDate < now) {
          nextStartDate.setDate(nextStartDate.getDate() + 1);
        }
        
        nextEndDate = new Date(nextStartDate.getTime() + duration);
        break;
        
      case 'weekly':
        // Pour les lottos hebdomadaires, utiliser la date UTC comme base
        nextStartDate = new Date(now);
        // Conserver le jour de la semaine, les heures, minutes et secondes du lotto original
        const dayDiff = startDate.getDay() - nextStartDate.getDay();
        nextStartDate.setDate(nextStartDate.getDate() + (dayDiff >= 0 ? dayDiff : dayDiff + 7));
        nextStartDate.setHours(startDate.getHours(), startDate.getMinutes(), startDate.getSeconds(), 0);
        
        // Si la date calculée est dans le passé, ajouter une semaine
        if (nextStartDate < now) {
          nextStartDate.setDate(nextStartDate.getDate() + 7);
        }
        
        nextEndDate = new Date(nextStartDate.getTime() + duration);
        break;
        
      case 'yearly':
        // Pour les lottos annuels, utiliser l'année UTC actuelle ou la suivante
        nextStartDate = new Date(startDate);
        nextStartDate.setFullYear(now.getFullYear());
        
        // Si la date calculée est dans le passé, utiliser l'année suivante
        if (nextStartDate < now) {
          nextStartDate.setFullYear(now.getFullYear() + 1);
        }
        
        nextEndDate = new Date(nextStartDate.getTime() + duration);
        break;
        
      default:
        // Par défaut, utiliser la date UTC actuelle
        nextStartDate = new Date(now);
        nextEndDate = new Date(now.getTime() + duration);
    }
    
    return { nextStartDate, nextEndDate };
  }

  /**
   * Exécute manuellement la vérification des récurrences pour un lotto spécifique
   */
  static async manuallyCheckRecurrence(lottoId: string): Promise<boolean> {
    try {
      const lotto = await LottoService.getLotto(lottoId);
      if (!lotto) {
        throw new Error('Lotto non trouvé');
      }

      if (lotto.frequency === 'once') {
        throw new Error('Ce lotto n\'est pas récurrent');
      }

      await this.processRecurringLotto(lotto);
      return true;
    } catch (error) {
      console.error(`Erreur lors de la vérification manuelle de la récurrence pour ${lottoId}:`, error);
      throw error;
    }
  }
}